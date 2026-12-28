import JSZip from 'jszip';

export const LIMITS = {
  maxZipBytes: 10 * 1024 * 1024, // 10 MB
  maxUnpackedBytes: 25 * 1024 * 1024, // 25 MB
  maxFileCount: 300,
  maxSingleFileBytes: 200 * 1024, // 200 KB
} as const;

const SUPPORTED_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

const SKIPPED_SEGMENTS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.vercel',
  'coverage',
  '__tests__',
  'test',
  'tests',
  '.turbo',
  '.cache',
]);

export interface LoadedSourceFile {
  path: string;
  content: string;
  bytes: number;
}

export interface ScanResult {
  files: LoadedSourceFile[];
  skippedEnv: number;
  skippedLarge: number;
  skippedDirs: number;
  skippedUnsupported: number;
  omittedCount?: number;
  sourceLabel: string;
}

export class CodeScanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CodeScanError';
  }
}

export function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

export function isEnvPath(relPath: string): boolean {
  const base = relPath.split('/').pop()?.toLowerCase() ?? '';
  if (base === '.env') return true;
  if (base.startsWith('.env.') && base !== '.env.example') return true;
  return false;
}

export function isSkippedDirectory(relPath: string): boolean {
  const segments = relPath.split('/');
  // Check parent directory segments
  for (let i = 0; i < segments.length - 1; i++) {
    if (SKIPPED_SEGMENTS.has(segments[i])) return true;
  }
  return false;
}

export function isTestFilePath(relPath: string): boolean {
  const base = (relPath.split('/').pop() ?? '').toLowerCase();
  if (base.endsWith('.d.ts')) return true;
  if (/^test\.(ts|tsx|js|jsx|mjs|cjs)$/.test(base)) return true;
  return (
    base.includes('.test.') ||
    base.includes('.spec.') ||
    base.startsWith('test_') ||
    base.endsWith('_test.ts') ||
    base.endsWith('_test.js')
  );
}

export function isSupportedCodeFile(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function makeSkippedSummary(res: ScanResult): string {
  const parts: string[] = [];
  if (res.skippedEnv > 0) parts.push(`${res.skippedEnv} .env`);
  if (res.skippedLarge > 0) parts.push(`${res.skippedLarge} large (>200 KB)`);
  if (res.skippedDirs > 0) parts.push(`${res.skippedDirs} build/dependency/test`);
  if (res.skippedUnsupported > 0) parts.push(`${res.skippedUnsupported} non-JS/TS`);
  const omittedNote =
    res.omittedCount && res.omittedCount > 0
      ? ` ${res.omittedCount} eligible file${res.omittedCount === 1 ? ' was' : 's were'} left out (limit ${LIMITS.maxFileCount} or fetch failed).`
      : '';
  const skipped = parts.length > 0 ? `Skipped: ${parts.join(', ')}.` : '';
  return `${skipped}${omittedNote}`.trim();
}

export { makeSkippedSummary };

function validateNonEmpty(res: ScanResult): ScanResult {
  if (res.files.length === 0) {
    if (res.skippedLarge > 0 && res.skippedUnsupported === 0) {
      throw new CodeScanError(
        `All matching JavaScript/TypeScript files were larger than ${Math.round(LIMITS.maxSingleFileBytes / 1024)} KB. Try a smaller folder or file.`
      );
    }
    if (res.skippedUnsupported > 0 || res.skippedDirs > 0 || res.skippedEnv > 0) {
      throw new CodeScanError(
        'No supported JavaScript or TypeScript source files were found. Upload .js, .jsx, .ts, .tsx, .mjs, or .cjs files (tests, .env, node_modules, and build folders are skipped).'
      );
    }
    throw new CodeScanError(
      'That selection looks empty. Add a JavaScript or TypeScript file, folder, or ZIP.'
    );
  }
  return res;
}

export async function readFilesFromZip(zipFile: File): Promise<ScanResult> {
  if (zipFile.size === 0) {
    throw new CodeScanError('This ZIP file is empty.');
  }
  if (zipFile.size > LIMITS.maxZipBytes) {
    throw new CodeScanError(
      `This ZIP is ${(zipFile.size / (1024 * 1024)).toFixed(1)} MB. The maximum allowed ZIP size is ${Math.round(LIMITS.maxZipBytes / (1024 * 1024))} MB.`
    );
  }

  let zip: JSZip;
  try {
    const buffer = await zipFile.arrayBuffer();
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new CodeScanError('Could not open this ZIP file. It may be corrupted or not a valid .zip archive.');
  }

  const result: ScanResult = {
    files: [],
    skippedEnv: 0,
    skippedLarge: 0,
    skippedDirs: 0,
    skippedUnsupported: 0,
    sourceLabel: zipFile.name,
  };

  let totalUnpacked = 0;

  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const rel = normalizeRelPath(entryName);
    if (!rel) continue;

    if (isSkippedDirectory(rel)) {
      result.skippedDirs++;
      continue;
    }
    if (isEnvPath(rel)) {
      result.skippedEnv++;
      continue;
    }
    if (!isSupportedCodeFile(rel) || isTestFilePath(rel)) {
      result.skippedUnsupported++;
      continue;
    }

    const bytes = await entry.async('uint8array');
    totalUnpacked += bytes.byteLength;
    if (totalUnpacked > LIMITS.maxUnpackedBytes) {
      throw new CodeScanError(
        `This ZIP unpacks to more than ${Math.round(LIMITS.maxUnpackedBytes / (1024 * 1024))} MB. Please pick a smaller repo or subfolder.`
      );
    }
    if (bytes.byteLength > LIMITS.maxSingleFileBytes) {
      result.skippedLarge++;
      continue;
    }
    if (result.files.length >= LIMITS.maxFileCount) {
      throw new CodeScanError(
        `Too many source files (limit is ${LIMITS.maxFileCount}). Upload a smaller folder or subfolder.`
      );
    }

    const content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    result.files.push({ path: rel, content, bytes: bytes.byteLength });
  }

  return validateNonEmpty(result);
}

export async function readFilesFromList(fileList: File[] | FileList): Promise<ScanResult> {
  const list = Array.from(fileList);
  if (list.length === 0) {
    throw new CodeScanError('No files were selected. Try picking a file, folder, or ZIP.');
  }

  // If user selected or dropped a single .zip file, handle it via JSZip
  if (list.length === 1 && list[0].name.toLowerCase().endsWith('.zip')) {
    return readFilesFromZip(list[0]);
  }

  const result: ScanResult = {
    files: [],
    skippedEnv: 0,
    skippedLarge: 0,
    skippedDirs: 0,
    skippedUnsupported: 0,
    sourceLabel: list.length === 1 ? list[0].name : `${list.length} selected items`,
  };

  let totalBytes = 0;

  for (const file of list) {
    const withPath = file as File & { webkitRelativePath?: string };
    const rel = normalizeRelPath(withPath.webkitRelativePath || file.name);
    if (!rel) continue;

    if (isSkippedDirectory(rel)) {
      result.skippedDirs++;
      continue;
    }
    if (isEnvPath(rel)) {
      result.skippedEnv++;
      continue;
    }
    if (!isSupportedCodeFile(rel) || isTestFilePath(rel)) {
      result.skippedUnsupported++;
      continue;
    }

    totalBytes += file.size;
    if (totalBytes > LIMITS.maxUnpackedBytes) {
      throw new CodeScanError(
        `The selected files exceed the ${Math.round(LIMITS.maxUnpackedBytes / (1024 * 1024))} MB limit. Pick a smaller folder.`
      );
    }
    if (file.size > LIMITS.maxSingleFileBytes) {
      result.skippedLarge++;
      continue;
    }
    if (result.files.length >= LIMITS.maxFileCount) {
      throw new CodeScanError(
        `Too many source files (limit is ${LIMITS.maxFileCount}). Upload a smaller folder.`
      );
    }

    const content = await file.text();
    result.files.push({ path: rel, content, bytes: file.size });
  }

  return validateNonEmpty(result);
}

interface WebkitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: (e: Error) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: WebkitEntry[]) => void, err?: (e: Error) => void) => void;
  };
}

async function readAllDirectoryEntries(entry: WebkitEntry): Promise<WebkitEntry[]> {
  if (!entry.createReader) return [];
  const reader = entry.createReader();
  const collected: WebkitEntry[] = [];
  while (true) {
    const batch = await new Promise<WebkitEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    collected.push(...batch);
  }
  return collected;
}

export async function readFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<ScanResult> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => {
      const anyItem = item as DataTransferItem & { webkitGetAsEntry?: () => unknown };
      return (anyItem.webkitGetAsEntry ? anyItem.webkitGetAsEntry() : null) as WebkitEntry | null;
    })
    .filter((e): e is WebkitEntry => e !== null);

  if (entries.length === 0) {
    return readFilesFromList(dataTransfer.files);
  }

  // Single dropped ZIP file
  if (entries.length === 1 && entries[0].isFile && entries[0].name.toLowerCase().endsWith('.zip')) {
    const file = await new Promise<File>((resolve, reject) => {
      entries[0].file?.(resolve, reject);
    });
    return readFilesFromZip(file);
  }

  const result: ScanResult = {
    files: [],
    skippedEnv: 0,
    skippedLarge: 0,
    skippedDirs: 0,
    skippedUnsupported: 0,
    sourceLabel: entries[0].name,
  };

  let totalBytes = 0;

  const walk = async (entry: WebkitEntry): Promise<void> => {
    const rel = normalizeRelPath(entry.fullPath || entry.name);
    if (entry.isDirectory) {
      if (SKIPPED_SEGMENTS.has(entry.name)) {
        result.skippedDirs++;
        return;
      }
      const children = await readAllDirectoryEntries(entry);
      for (const child of children) {
        await walk(child);
      }
      return;
    }

    if (isSkippedDirectory(rel)) {
      result.skippedDirs++;
      return;
    }
    if (isEnvPath(rel)) {
      result.skippedEnv++;
      continueNoop();
      return;
    }
    if (!isSupportedCodeFile(rel) || isTestFilePath(rel)) {
      result.skippedUnsupported++;
      return;
    }

    const file = await new Promise<File>((resolve, reject) => {
      entry.file?.(resolve, reject);
    });

    totalBytes += file.size;
    if (totalBytes > LIMITS.maxUnpackedBytes) {
      throw new CodeScanError(
        `This folder exceeds the ${Math.round(LIMITS.maxUnpackedBytes / (1024 * 1024))} MB limit. Drop a smaller subfolder.`
      );
    }
    if (file.size > LIMITS.maxSingleFileBytes) {
      result.skippedLarge++;
      return;
    }
    if (result.files.length >= LIMITS.maxFileCount) {
      throw new CodeScanError(
        `Too many source files (limit is ${LIMITS.maxFileCount}). Drop a smaller subfolder.`
      );
    }

    const content = await file.text();
    result.files.push({ path: rel, content, bytes: file.size });
  };

  for (const entry of entries) {
    await walk(entry);
  }

  return validateNonEmpty(result);
}

function continueNoop(): void {
  // no-op helper
}

export function parseGitHubRepoUrl(input: string): { owner: string; repo: string; branch?: string } | null {
  const trimmed = input.trim();
  const match = trimmed.match(
    /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/tree\/([^/?#]+))?\/?$/i
  );
  if (!match) return null;
  return {
    owner: match[1],
    repo: match[2],
    branch: match[3] ? decodeURIComponent(match[3]) : undefined,
  };
}

export async function readFilesFromGitHub(repoUrl: string): Promise<ScanResult> {
  const parsed = parseGitHubRepoUrl(repoUrl);
  if (!parsed) {
    throw new CodeScanError(
      'Enter a valid public GitHub repository link, like https://github.com/owner/repo.'
    );
  }

  const headers = { Accept: 'application/vnd.github+json' };
  const handleStatusError = (status: number) => {
    if (status === 404) {
      throw new CodeScanError(
        'Repository not found or it is private. Break My Repo can only read public GitHub repos.'
      );
    }
    if (status === 403 || status === 429) {
      throw new CodeScanError(
        'GitHub rate limit reached. Try again later, or drop a ZIP/folder of the repo instead.'
      );
    }
    throw new CodeScanError(`GitHub returned an error (HTTP ${status}). Try downloading a ZIP and dropping it here.`);
  };

  let branch = parsed.branch;
  if (!branch) {
    let repoRes: Response;
    try {
      repoRes = await fetch(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, { headers });
    } catch {
      throw new CodeScanError('Could not reach GitHub from your browser. Check your connection or upload a ZIP.');
    }
    if (!repoRes.ok) handleStatusError(repoRes.status);
    const repoJson = (await repoRes.json()) as { default_branch?: string; private?: boolean };
    if (repoJson.private) {
      throw new CodeScanError('This repository is private. Break My Repo can only read public GitHub repos.');
    }
    branch = repoJson.default_branch || 'main';
  }

  let treeRes: Response;
  try {
    treeRes = await fetch(
      `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      { headers }
    );
  } catch {
    throw new CodeScanError('Could not load the repository file list from GitHub.');
  }
  if (!treeRes.ok) handleStatusError(treeRes.status);

  const treeJson = (await treeRes.json()) as {
    tree?: Array<{ path: string; type: string; size?: number }>;
  };
  const entries = treeJson.tree || [];

  const result: ScanResult = {
    files: [],
    skippedEnv: 0,
    skippedLarge: 0,
    skippedDirs: 0,
    skippedUnsupported: 0,
    sourceLabel: `${parsed.owner}/${parsed.repo}`,
  };

  const candidates: Array<{ path: string; size: number }> = [];
  for (const item of entries) {
    if (item.type !== 'blob') continue;
    const rel = normalizeRelPath(item.path);
    if (isSkippedDirectory(rel)) {
      result.skippedDirs++;
      continue;
    }
    if (isEnvPath(rel)) {
      result.skippedEnv++;
      continue;
    }
    if (!isSupportedCodeFile(rel) || isTestFilePath(rel)) {
      result.skippedUnsupported++;
      continue;
    }
    if ((item.size ?? 0) > LIMITS.maxSingleFileBytes) {
      result.skippedLarge++;
      continue;
    }
    candidates.push({ path: rel, size: item.size ?? 0 });
  }

  if (candidates.length === 0) {
    return validateNonEmpty(result);
  }

  // Fetch up to LIMITS.maxFileCount (300) eligible files with limited concurrency
  const toFetch = candidates.slice(0, LIMITS.maxFileCount);
  let omittedCount = Math.max(0, candidates.length - toFetch.length);
  let totalBytes = 0;
  let rateLimited = false;
  let exceededSize = false;
  let cursor = 0;
  const CONCURRENCY = 6;

  const worker = async () => {
    while (true) {
      if (rateLimited || exceededSize) return;
      const idx = cursor++;
      if (idx >= toFetch.length) return;
      const c = toFetch[idx];
      const encodedPath = c.path.split('/').map(encodeURIComponent).join('/');
      const rawUrl = `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${encodeURIComponent(branch)}/${encodedPath}`;
      let fileRes: Response;
      try {
        fileRes = await fetch(rawUrl);
      } catch {
        omittedCount++;
        continue;
      }
      if (fileRes.status === 403 || fileRes.status === 429) {
        rateLimited = true;
        return;
      }
      if (!fileRes.ok) {
        omittedCount++;
        continue;
      }
      const content = await fileRes.text();
      const bytes = new TextEncoder().encode(content).byteLength;
      if (totalBytes + bytes > LIMITS.maxUnpackedBytes) {
        exceededSize = true;
        return;
      }
      totalBytes += bytes;
      result.files.push({ path: c.path, content, bytes });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, toFetch.length) }, () => worker())
  );

  if (rateLimited) {
    throw new CodeScanError(
      'GitHub rate limit reached while reading files. Try dropping a ZIP or folder instead.'
    );
  }
  if (exceededSize) {
    throw new CodeScanError('The repository files exceeded the browser size limit.');
  }
  result.omittedCount = omittedCount;

  return validateNonEmpty(result);
}
