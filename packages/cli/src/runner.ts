import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { TestRunResult } from './types.js';

const MAX_OUTPUT_CHARS = 4000;

export function detectTestCommand(projectDir: string): string | null {
  const pkgPath = path.join(projectDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;

  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    const testScript = pkg.scripts?.test;
    if (!testScript) return null;
    if (testScript.includes('no test specified')) return null;
    return 'npm test';
  } catch {
    return null;
  }
}

function killProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('close', () => resolve());
      killer.on('error', () => resolve());
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // already exited
        }
      }
      resolve();
    }
  });
}

/**
 * Runs a test command inside `cwd` with a strict timeout.
 * Kills the entire process tree if the timeout expires (e.g., infinite loop bug).
 */
export function runTests(
  command: string,
  cwd: string,
  timeoutMs = 30_000
): Promise<TestRunResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = '';
    let settled = false;
    let timedOut = false;

    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CI: '1',
        FORCE_COLOR: '0',
      },
    });

    const appendOutput = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > MAX_OUTPUT_CHARS * 2) {
        output = output.slice(-MAX_OUTPUT_CHARS);
      }
    };

    child.stdout?.on('data', appendOutput);
    child.stderr?.on('data', appendOutput);

    const timer = setTimeout(async () => {
      timedOut = true;
      if (child.pid !== undefined) {
        await killProcessTree(child.pid);
      }
      if (!settled) {
        settled = true;
        resolve({
          passed: false,
          exitCode: null,
          timedOut: true,
          durationMs: Date.now() - started,
          output: output.slice(-MAX_OUTPUT_CHARS),
        });
      }
    }, timeoutMs);

    const finish = (exitCode: number | null) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({
        passed: !timedOut && exitCode === 0,
        exitCode,
        timedOut,
        durationMs: Date.now() - started,
        output: output.slice(-MAX_OUTPUT_CHARS),
      });
    };

    child.on('error', (err) => {
      output += `\nSpawn error: ${err.message}`;
      finish(1);
    });

    child.on('close', (code) => {
      finish(code);
    });
  });
}
