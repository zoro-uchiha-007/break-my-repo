import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SandboxInfo } from './types.js';

const SANDBOX_PREFIX = 'break-my-repo-';
const OWNER_FILE = '.break-my-repo-owner';

const SKIP_DIRS = new Set([
  '.git',
  '.next',
  '.vercel',
  'coverage',
  '.turbo',
  '.cache',
]);

export function isEnvFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === '.env') return true;
  if (lower.startsWith('.env.') && lower !== '.env.example') return true;
  return false;
}

/**
 * Estimates total bytes in a directory tree (stops early if exceeding maxBytes).
 */
export function measureDirectoryBytes(dir: string, maxBytes: number): { bytes: number; exceeded: boolean } {
  let bytes = 0;
  const stack = [dir];

  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        try {
          bytes += fs.statSync(fullPath).size;
          if (bytes > maxBytes) {
            return { bytes, exceeded: true };
          }
        } catch {
          // ignore unreadable files
        }
      }
    }
  }

  return { bytes, exceeded: false };
}

function copyDirectoryRecursive(
  src: string,
  dest: string,
  rootSrc: string,
  options: { includeEnv: boolean; skippedEnvFiles: string[]; insideNodeModules: boolean }
): void {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (!options.insideNodeModules) {
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) {
        continue;
      }
      if (entry.isFile() && isEnvFile(entry.name) && !options.includeEnv) {
        const rel = path.relative(rootSrc, srcPath).replace(/\\/g, '/');
        options.skippedEnvFiles.push(rel);
        continue;
      }
    }

    if (entry.isDirectory()) {
      copyDirectoryRecursive(srcPath, destPath, rootSrc, {
        ...options,
        insideNodeModules: options.insideNodeModules || entry.name === 'node_modules',
      });
    } else if (entry.isSymbolicLink()) {
      // Never copy or recreate symlinks pointing outside the sandbox.
      // For node_modules/.bin symlinks, dereferencing a local file target is safer
      // than preserving external symlinks.
      try {
        const targetStat = fs.statSync(srcPath);
        if (targetStat.isFile()) {
          fs.copyFileSync(srcPath, destPath);
        }
      } catch {
        // skip dangling symlink
      }
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export interface CreateSandboxOptions {
  includeEnv?: boolean;
  maxNodeModulesMb?: number;
}

/**
 * Copies the target project into a uniquely created directory inside os.tmpdir().
 * Never symlinks or junctions node_modules, and skips .env files by default.
 */
export function createSandbox(
  sourceDir: string,
  options: CreateSandboxOptions = {}
): SandboxInfo {
  const resolvedSource = path.resolve(sourceDir);
  if (!fs.existsSync(resolvedSource) || !fs.statSync(resolvedSource).isDirectory()) {
    throw new Error(`Target directory does not exist or is not a directory: ${sourceDir}`);
  }

  const includeEnv = options.includeEnv ?? false;
  const maxNodeModulesMb = options.maxNodeModulesMb ?? 500;
  const maxBytes = maxNodeModulesMb * 1024 * 1024;

  const nodeModulesPath = path.join(resolvedSource, 'node_modules');
  let nodeModulesBytes = 0;
  let copiedNodeModules = false;

  if (fs.existsSync(nodeModulesPath) && fs.statSync(nodeModulesPath).isDirectory()) {
    const measured = measureDirectoryBytes(nodeModulesPath, maxBytes);
    nodeModulesBytes = measured.bytes;
    if (measured.exceeded) {
      throw new Error(
        `node_modules is larger than ${maxNodeModulesMb} MB. ` +
        `Break My Repo copies node_modules instead of symlinking it. ` +
        `Re-run with --max-node-modules-mb <limit> if you want to copy it.`
      );
    }
    copiedNodeModules = true;
  }

  const tmpRoot = path.resolve(os.tmpdir());
  const tempDir = fs.mkdtempSync(path.join(tmpRoot, SANDBOX_PREFIX));
  const token = crypto.randomBytes(24).toString('hex');
  const skippedEnvFiles: string[] = [];

  try {
    fs.writeFileSync(path.join(tempDir, OWNER_FILE), token, { encoding: 'utf8', mode: 0o600 });
    copyDirectoryRecursive(resolvedSource, tempDir, resolvedSource, {
      includeEnv,
      skippedEnvFiles,
      insideNodeModules: false,
    });
  } catch (err) {
    // Clean up partial sandbox safely before rethrowing
    safeCleanupSandbox({
      tempDir,
      token,
      skippedEnvFiles,
      copiedNodeModules,
      nodeModulesBytes,
    });
    throw err;
  }

  return {
    tempDir,
    token,
    skippedEnvFiles,
    copiedNodeModules,
    nodeModulesBytes,
  };
}

/**
 * Deletes the sandbox ONLY if it resides strictly inside os.tmpdir(),
 * matches the CLI prefix, and carries the matching ownership token.
 */
export function safeCleanupSandbox(sandbox: SandboxInfo | null | undefined): boolean {
  if (!sandbox) return false;

  const tmpRoot = path.resolve(os.tmpdir());
  const target = path.resolve(sandbox.tempDir);
  const tmpPrefix = tmpRoot.endsWith(path.sep) ? tmpRoot : tmpRoot + path.sep;

  if (!target.startsWith(tmpPrefix)) {
    return false;
  }
  if (!path.basename(target).startsWith(SANDBOX_PREFIX)) {
    return false;
  }
  if (!fs.existsSync(target)) {
    return false;
  }

  const ownerPath = path.join(target, OWNER_FILE);
  try {
    const storedToken = fs.readFileSync(ownerPath, 'utf8').trim();
    if (storedToken !== sandbox.token) {
      return false;
    }
  } catch {
    return false;
  }

  fs.rmSync(target, { recursive: true, force: true });
  return true;
}

/**
 * Registers exit/signal/crash handlers to guarantee cleanup of the active sandbox.
 */
export function registerSandboxCleanupHandlers(getSandbox: () => SandboxInfo | null): () => void {
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      safeCleanupSandbox(getSandbox());
    } catch {
      // best effort during shutdown
    }
  };

  const onSigint = () => {
    cleanup();
    process.stderr.write('\n[break-my-repo] Interrupted. Temporary copy deleted.\n');
    process.exit(130);
  };

  const onSigterm = () => {
    cleanup();
    process.exit(143);
  };

  const onUncaught = (err: Error) => {
    cleanup();
    process.stderr.write(`\n[break-my-repo] Unexpected error: ${err.message}\n`);
    process.exit(1);
  };

  process.on('exit', cleanup);
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);
  process.on('uncaughtException', onUncaught);

  return () => {
    process.off('exit', cleanup);
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    process.off('uncaughtException', onUncaught);
  };
}
