#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';
import { formatUnifiedDiff } from './diff.js';
import {
  calculateScore,
  formatDuration,
  getHint,
  isCorrectGuess,
  parseGuess,
} from './game.js';
import {
  generateMutationsForProject,
  shuffleCandidates,
} from './mutator.js';
import { detectTestCommand, runTests } from './runner.js';
import {
  createSandbox,
  registerSandboxCleanupHandlers,
  safeCleanupSandbox,
} from './sandbox.js';
import {
  ALL_BUG_TYPES,
  BUG_TYPE_LABELS,
  type BugType,
  type CliOptions,
  type MutationCandidate,
  type SandboxInfo,
} from './types.js';

const VERSION = '0.1.0';
const USE_COLOR = Boolean(process.stdout.isTTY && !process.env.NO_COLOR);

function color(code: number, text: string): string {
  return USE_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text;
}

const c = {
  bold: (s: string) => color(1, s),
  dim: (s: string) => color(90, s),
  red: (s: string) => color(31, s),
  green: (s: string) => color(32, s),
  yellow: (s: string) => color(33, s),
  cyan: (s: string) => color(36, s),
};

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    targetDir: process.cwd(),
    timeoutMs: 30_000,
    includeEnv: false,
    maxNodeModulesMb: 500,
    nonInteractive: false,
    showHelp: false,
    showVersion: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.showHelp = true;
    } else if (arg === '--version' || arg === '-v') {
      options.showVersion = true;
    } else if (arg === '--include-env') {
      options.includeEnv = true;
    } else if (arg === '--non-interactive') {
      options.nonInteractive = true;
    } else if (arg === '--test' && argv[i + 1]) {
      options.testCommand = argv[++i];
    } else if (arg === '--timeout' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error('--timeout must be a positive number of milliseconds.');
      }
      options.timeoutMs = parsed;
    } else if (arg === '--max-node-modules-mb' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error('--max-node-modules-mb must be a positive number.');
      }
      options.maxNodeModulesMb = parsed;
    } else if (arg === '--bug-type' && argv[i + 1]) {
      const val = argv[++i] as BugType;
      if (!ALL_BUG_TYPES.includes(val)) {
        throw new Error(
          `Unknown --bug-type "${val}". Valid options: ${ALL_BUG_TYPES.join(', ')}`
        );
      }
      options.bugType = val;
    } else if (arg === '--seed' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (!Number.isFinite(parsed)) {
        throw new Error('--seed must be an integer.');
      }
      options.seed = parsed;
    } else if (!arg.startsWith('-')) {
      options.targetDir = path.resolve(arg);
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  return options;
}

function printHelp(): void {
  console.log(`
${c.bold('break-my-repo')} v${VERSION}
Plant one realistic bug in a temporary copy of your JS/TS repo and time how long you take to find it.

${c.bold('Usage:')}
  node packages/cli/dist/cli.js [target-dir] [options]
  (Not published to npm yet — run locally after building with "npm --prefix packages/cli run build".)

${c.bold('Options:')}
  --test <cmd>              Custom test command (default: "npm test")
  --timeout <ms>            Per-test-run timeout in ms (default: 30000)
  --bug-type <type>         Limit to one bug type: ${ALL_BUG_TYPES.join(', ')}
  --seed <n>                Deterministic seed for bug selection
  --include-env             Include .env files in temp copy (skipped by default)
  --max-node-modules-mb <n> Max node_modules size to copy (default: 500)
  --non-interactive         Plant and verify a bug, print JSON summary, then clean up
  -h, --help                Show help
  -v, --version             Show version

${c.bold('During the game:')}
  <file>:<line>             Submit your guess (e.g. src/cart.ts:24)
  hint                      Reveal the next hint (up to 4)
  give up                   End the round and show the diff
`);
}

function printWarning(): void {
  console.log(c.yellow('┌──────────────────────────────────────────────────────────────────┐'));
  console.log(c.yellow('│  WARNING: break-my-repo executes this project\'s test suite.      │'));
  console.log(c.yellow('│  Only run it on trusted code. Original files are never modified. │'));
  console.log(c.yellow('└──────────────────────────────────────────────────────────────────┘'));
}

async function main(): Promise<void> {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(c.red(`Error: ${(err as Error).message}`));
    process.exit(1);
  }

  if (options.showHelp) {
    printHelp();
    return;
  }
  if (options.showVersion) {
    console.log(VERSION);
    return;
  }

  console.log('');
  console.log(c.bold(c.cyan('  BREAK MY REPO  ')) + c.dim(`v${VERSION}`));
  console.log('');
  printWarning();
  console.log('');

  const testCommand = options.testCommand ?? detectTestCommand(options.targetDir);
  if (!testCommand) {
    console.error(
      c.red(
        'No test script found in package.json (or it is the default placeholder). Pass --test "<cmd>".'
      )
    );
    process.exit(1);
  }

  let activeSandbox: SandboxInfo | null = null;
  const unregisterCleanup = registerSandboxCleanupHandlers(() => activeSandbox);

  try {
    console.log(c.dim('Copying project to a temporary folder (never symlinks node_modules)...'));
    activeSandbox = createSandbox(options.targetDir, {
      includeEnv: options.includeEnv,
      maxNodeModulesMb: options.maxNodeModulesMb,
    });

    if (activeSandbox.skippedEnvFiles.length > 0) {
      console.log(
        c.yellow(
          `Skipped ${activeSandbox.skippedEnvFiles.length} .env file(s) by default: ${activeSandbox.skippedEnvFiles.join(', ')}`
        )
      );
      console.log(c.dim('If tests need them, re-run with --include-env after confirming.'));
    }

    // 1. Baseline flakiness check: tests MUST pass twice before planting any bug.
    console.log(c.dim(`Running baseline tests (1/2): ${testCommand} (timeout ${options.timeoutMs}ms)...`));
    const base1 = await runTests(testCommand, activeSandbox.tempDir, options.timeoutMs);
    if (!base1.passed) {
      console.error(
        c.red(
          base1.timedOut
            ? `Baseline test run 1 timed out after ${options.timeoutMs}ms. Stopping.`
            : 'Tests failed BEFORE any bug was planted (run 1/2). Fix failing tests first and try again.'
        )
      );
      if (activeSandbox.skippedEnvFiles.length > 0) {
        console.error(c.yellow('Note: .env files were skipped. If tests require them, re-run with --include-env.'));
      }
      if (base1.output.trim()) {
        console.error(c.dim(base1.output.trim().slice(-1200)));
      }
      process.exitCode = 1;
      return;
    }

    console.log(c.dim('Running baseline tests (2/2) to rule out flaky tests...'));
    const base2 = await runTests(testCommand, activeSandbox.tempDir, options.timeoutMs);
    if (!base2.passed) {
      console.error(
        c.red(
          base2.timedOut
            ? `Baseline test run 2 timed out after ${options.timeoutMs}ms. Stopping.`
            : 'Tests appear flaky: passed run 1/2 but failed run 2/2. Stopping.'
        )
      );
      process.exitCode = 1;
      return;
    }
    console.log(c.green('✓ Baseline tests passed twice consistently.'));

    // 2. Parse AST and gather mutation candidates
    const allCandidates = generateMutationsForProject(activeSandbox.tempDir, options.bugType);
    if (allCandidates.length === 0) {
      console.error(
        c.red(
          options.bugType
            ? `No AST mutation candidates found for bug type "${options.bugType}".`
            : 'No eligible JavaScript/TypeScript source files or AST mutation candidates found.'
        )
      );
      process.exitCode = 1;
      return;
    }

    const candidates = shuffleCandidates(allCandidates, options.seed);
    console.log(
      c.dim(`Found ${candidates.length} AST mutation candidate(s). Searching for a consistently test-breaking bug...`)
    );

    let chosen: MutationCandidate | null = null;
    let firstFailureOutput = '';
    let timedOutBug = false;

    for (const candidate of candidates) {
      const targetPath = path.join(activeSandbox.tempDir, candidate.file);
      fs.writeFileSync(targetPath, candidate.mutatedSource, 'utf8');

      const run1 = await runTests(testCommand, activeSandbox.tempDir, options.timeoutMs);
      if (run1.passed) {
        // Restore and try next
        fs.writeFileSync(targetPath, candidate.originalSource, 'utf8');
        continue;
      }

      // Consistency check: mutated code must fail TWICE in a row
      const run2 = await runTests(testCommand, activeSandbox.tempDir, options.timeoutMs);
      if (run2.passed) {
        // Flaky failure — restore and skip
        fs.writeFileSync(targetPath, candidate.originalSource, 'utf8');
        continue;
      }

      chosen = candidate;
      firstFailureOutput = run1.output;
      timedOutBug = run1.timedOut && run2.timedOut;
      break;
    }

    if (!chosen) {
      console.error(
        c.red('No qualifying bug found: none of the AST mutations caused tests to fail consistently twice.')
      );
      process.exitCode = 1;
      return;
    }

    if (options.nonInteractive) {
      console.log(
        JSON.stringify(
          {
            status: 'bug-planted',
            bugType: chosen.bugType,
            file: chosen.file,
            line: chosen.line,
            endLine: chosen.endLine,
            description: chosen.description,
            timedOut: timedOutBug,
            candidatesChecked: candidates.indexOf(chosen) + 1,
            totalCandidates: candidates.length,
            tempDir: activeSandbox.tempDir,
            skippedEnvFiles: activeSandbox.skippedEnvFiles,
          },
          null,
          2
        )
      );
      return;
    }

    console.log('');
    console.log(c.green('✓ One realistic bug has been planted in the temporary copy!'));
    console.log(c.bold('Open this folder in your editor:'));
    console.log(`  ${c.cyan(activeSandbox.tempDir)}`);
    console.log('');
    console.log(
      timedOutBug
        ? c.yellow('Clue: The test suite now times out on the broken copy.')
        : c.dim('Clue: At least one previously passing test now fails consistently.')
    );
    if (firstFailureOutput.trim() && !timedOutBug) {
      const summary = firstFailureOutput
        .trim()
        .split(/\r?\n/)
        .slice(-6)
        .join('\n');
      console.log(c.dim(summary));
    }
    console.log('');
    console.log(`Type ${c.bold('file:line')} to guess (e.g. src/cart.ts:14), ${c.bold('hint')} for a hint, or ${c.bold('give up')}.`);
    console.log('');

    const rl = readline.createInterface({ input, output });
    const startedAt = Date.now();
    let hintsUsed = 0;
    let wrongGuesses = 0;
    let solved = false;
    let interrupted = false;

    rl.on('SIGINT', () => {
      interrupted = true;
      rl.close();
      process.exit(130);
    });

    try {
      while (true) {
        const answer = (await rl.question(c.cyan('guess> '))).trim();
        const lower = answer.toLowerCase();

        if (!answer) continue;

        if (lower === 'quit' || lower === 'give up' || lower === 'giveup' || lower === 'exit') {
          break;
        }

        if (lower === 'hint') {
          if (hintsUsed < 4) {
            hintsUsed++;
            console.log(c.yellow(getHint(chosen, hintsUsed)));
          } else {
            console.log(c.dim('All 4 hints already revealed. Guess file:line or type "give up".'));
          }
          continue;
        }

        const parsed = parseGuess(answer);
        if (!parsed) {
          console.log(c.dim('Please enter file:line (e.g. src/math.ts:12), "hint", or "give up".'));
          continue;
        }

        const check = isCorrectGuess(parsed, chosen);
        if (check.correct) {
          solved = true;
          break;
        }

        wrongGuesses++;
        if (check.fileMatch) {
          console.log(c.yellow('Right file, wrong line. Keep looking!'));
        } else {
          console.log(c.red('Not quite — try another file or type "hint".'));
        }
      }
    } finally {
      rl.close();
    }

    const elapsedMs = Date.now() - startedAt;
    const score = calculateScore({
      solved,
      elapsedSeconds: elapsedMs / 1000,
      hintsUsed,
      wrongGuesses,
    });

    console.log('');
    console.log(solved ? c.bold(c.green('🎉 Bug found!')) : c.bold(c.yellow('Round ended.')));
    console.log(`  Bug type:      ${BUG_TYPE_LABELS[chosen.bugType]} (${chosen.bugType})`);
    console.log(`  Location:      ${chosen.file}:${chosen.line}`);
    console.log(`  Time:          ${formatDuration(elapsedMs)}`);
    console.log(`  Hints used:    ${hintsUsed}/4`);
    console.log(`  Wrong guesses: ${wrongGuesses}`);
    console.log(`  Score:         ${c.bold(String(score))}`);
    console.log('');
    console.log(c.bold('Planted bug diff (original → broken):'));
    console.log(formatUnifiedDiff(chosen.file, chosen.originalSource, chosen.mutatedSource, USE_COLOR));
    console.log('');
  } finally {
    unregisterCleanup();
    if (activeSandbox) {
      const removed = safeCleanupSandbox(activeSandbox);
      if (removed) {
        console.log(c.dim('Temporary copy deleted. Original files were never modified.'));
      }
    }
  }
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main().catch((err) => {
    console.error(c.red(`Fatal error: ${(err as Error).message}`));
    process.exit(1);
  });
}
