import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildUnifiedDiff } from './diff.js';
import { calculateScore, getHint, isCorrectGuess, parseGuess } from './game.js';
import { generateMutationsForSource } from './mutator.js';
import { runTests } from './runner.js';
import { createSandbox, isEnvFile, safeCleanupSandbox } from './sandbox.js';

function hashDir(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(dir, full).replace(/\\/g, '/');
        const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        out[rel] = hash;
      }
    }
  };
  walk(dir);
  return out;
}

test('mutator generates all 5 bug types via AST parsing', () => {
  const sample = `
export async function processOrder(items, limit, fetchPrice) {
  if (!items || items.length === 0) {
    return 0;
  }
  const price = await fetchPrice(items[0], limit);
  const adjusted = price + 1;
  return compute(adjusted, limit);
}
`;
  const candidates = generateMutationsForSource('src/order.ts', sample);
  const types = new Set(candidates.map((c) => c.bugType));
  assert.ok(types.has('flipped-condition'), 'missing flipped-condition');
  assert.ok(types.has('off-by-one'), 'missing off-by-one');
  assert.ok(types.has('removed-await'), 'missing removed-await');
  assert.ok(types.has('swapped-arguments'), 'missing swapped-arguments');
  assert.ok(types.has('removed-check'), 'missing removed-check');
});

test('sandbox skips .env files by default and copies without symlinking node_modules', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'bmr-fixture-'));
  try {
    fs.writeFileSync(path.join(fixture, '.env'), 'SECRET=123\n');
    fs.writeFileSync(path.join(fixture, '.env.local'), 'TOKEN=abc\n');
    fs.writeFileSync(path.join(fixture, '.env.example'), 'SECRET=\n');
    fs.mkdirSync(path.join(fixture, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(fixture, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(fixture, 'index.js'), 'export const x = 1;\n');

    const before = hashDir(fixture);
    const sandbox = createSandbox(fixture);
    try {
      assert.equal(fs.existsSync(path.join(sandbox.tempDir, '.env')), false);
      assert.equal(fs.existsSync(path.join(sandbox.tempDir, '.env.local')), false);
      assert.equal(fs.existsSync(path.join(sandbox.tempDir, '.env.example')), true);
      assert.equal(sandbox.skippedEnvFiles.length, 2);

      // Verify node_modules is a REAL copy, not a symlink/junction
      const nmStat = fs.lstatSync(path.join(sandbox.tempDir, 'node_modules'));
      assert.equal(nmStat.isSymbolicLink(), false);
      assert.equal(nmStat.isDirectory(), true);
      assert.equal(
        fs.existsSync(path.join(sandbox.tempDir, 'node_modules', 'pkg', 'index.js')),
        true
      );
    } finally {
      const removed = safeCleanupSandbox(sandbox);
      assert.equal(removed, true);
      assert.equal(fs.existsSync(sandbox.tempDir), false);
    }

    const after = hashDir(fixture);
    assert.deepEqual(after, before);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test('safeCleanupSandbox refuses to delete folders outside tmpdir or without matching token', () => {
  const innocentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'innocent-dir-'));
  try {
    const fakeResult = safeCleanupSandbox({
      tempDir: innocentDir,
      token: 'wrong-token',
      skippedEnvFiles: [],
      copiedNodeModules: false,
      nodeModulesBytes: 0,
    });
    assert.equal(fakeResult, false);
    assert.equal(fs.existsSync(innocentDir), true);
  } finally {
    fs.rmSync(innocentDir, { recursive: true, force: true });
  }
});

test('runner enforces timeout on infinite loops', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmr-timeout-'));
  try {
    const res = await runTests(
      `node -e "while (true) {}"`,
      dir,
      500
    );
    assert.equal(res.passed, false);
    assert.equal(res.timedOut, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isEnvFile recognizes .env variants except .env.example', () => {
  assert.equal(isEnvFile('.env'), true);
  assert.equal(isEnvFile('.env.production'), true);
  assert.equal(isEnvFile('.env.local'), true);
  assert.equal(isEnvFile('.env.example'), false);
  assert.equal(isEnvFile('config.env.ts'), false);
});

test('game guess parsing, hints, scoring, and diff', () => {
  const guess = parseGuess('./src/cart.mjs:12');
  assert.deepEqual(guess, { file: 'src/cart.mjs', line: 12 });

  const candidate = generateMutationsForSource(
    'src/cart.mjs',
    `export function check(a) {\n  return a === 1;\n}\n`,
    'flipped-condition'
  )[0];
  assert.ok(candidate);
  assert.equal(isCorrectGuess({ file: 'src/cart.mjs', line: 2 }, candidate).correct, true);
  assert.equal(isCorrectGuess({ file: 'src/cart.mjs', line: 99 }, candidate).correct, false);

  assert.match(getHint(candidate, 1), /Flipped condition/);
  assert.match(getHint(candidate, 2), /src\/cart\.mjs/);
  assert.match(getHint(candidate, 3), /check/);

  assert.equal(
    calculateScore({ solved: true, elapsedSeconds: 10, hintsUsed: 1, wrongGuesses: 1 }),
    780
  );
  assert.equal(
    calculateScore({ solved: false, elapsedSeconds: 10, hintsUsed: 0, wrongGuesses: 0 }),
    0
  );

  const diff = buildUnifiedDiff('src/cart.mjs', candidate.originalSource, candidate.mutatedSource);
  assert.ok(diff.some((d) => d.kind === 'remove' && d.text.includes('===')));
  assert.ok(diff.some((d) => d.kind === 'add' && d.text.includes('!==')));
});
