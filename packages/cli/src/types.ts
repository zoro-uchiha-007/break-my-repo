export type BugType =
  | 'flipped-condition'
  | 'off-by-one'
  | 'removed-await'
  | 'swapped-arguments'
  | 'removed-check';

export const ALL_BUG_TYPES: readonly BugType[] = [
  'flipped-condition',
  'off-by-one',
  'removed-await',
  'swapped-arguments',
  'removed-check',
] as const;

export const BUG_TYPE_LABELS: Record<BugType, string> = {
  'flipped-condition': 'Flipped condition',
  'off-by-one': 'Off-by-one error',
  'removed-await': 'Removed await',
  'swapped-arguments': 'Swapped arguments',
  'removed-check': 'Removed check',
};

export interface MutationCandidate {
  id: string;
  file: string; // relative POSIX path
  line: number; // 1-indexed start line
  endLine: number; // 1-indexed end line
  bugType: BugType;
  description: string;
  functionName: string | null;
  originalSource: string;
  mutatedSource: string;
}

export interface TestRunResult {
  passed: boolean;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  output: string;
}

export interface SandboxInfo {
  tempDir: string;
  token: string;
  skippedEnvFiles: string[];
  copiedNodeModules: boolean;
  nodeModulesBytes: number;
}

export interface CliOptions {
  targetDir: string;
  testCommand?: string;
  timeoutMs: number;
  includeEnv: boolean;
  maxNodeModulesMb: number;
  bugType?: BugType;
  seed?: number;
  nonInteractive: boolean;
  showHelp: boolean;
  showVersion: boolean;
}
