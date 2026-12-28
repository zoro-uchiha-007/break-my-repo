import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { BugType, MutationCandidate } from './types.js';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

const SKIP_DIRS = new Set([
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
]);

function isTestFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.d.ts')) return true;
  if (/^test\.(ts|tsx|js|jsx|mjs|cjs)$/.test(lower)) return true;
  return (
    lower.includes('.test.') ||
    lower.includes('.spec.') ||
    lower.startsWith('test_') ||
    lower.endsWith('_test.ts') ||
    lower.endsWith('_test.js')
  );
}

function getScriptKind(filePath: string): ts.ScriptKind {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.tsx':
      return ts.ScriptKind.TSX;
    case '.jsx':
      return ts.ScriptKind.JSX;
    case '.js':
    case '.mjs':
    case '.cjs':
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

function hasParseErrors(source: string, filePath: string): boolean {
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath)
  ) as ts.SourceFile & { parseDiagnostics?: ts.DiagnosticWithLocation[] };
  return Array.isArray(sf.parseDiagnostics) && sf.parseDiagnostics.length > 0;
}

function getEnclosingFunctionName(node: ts.Node): string | null {
  let curr: ts.Node | undefined = node.parent;
  while (curr) {
    if (ts.isFunctionDeclaration(curr) && curr.name) {
      return curr.name.text;
    }
    if (ts.isMethodDeclaration(curr) && ts.isIdentifier(curr.name)) {
      return curr.name.text;
    }
    if (ts.isFunctionExpression(curr) && curr.name) {
      return curr.name.text;
    }
    if (
      (ts.isArrowFunction(curr) || ts.isFunctionExpression(curr)) &&
      curr.parent &&
      ts.isVariableDeclaration(curr.parent) &&
      ts.isIdentifier(curr.parent.name)
    ) {
      return curr.parent.name.text;
    }
    curr = curr.parent;
  }
  return null;
}

function isGuardStatement(stmt: ts.Statement): boolean {
  if (ts.isReturnStatement(stmt) || ts.isThrowStatement(stmt)) {
    return true;
  }
  if (ts.isBlock(stmt) && stmt.statements.length > 0 && stmt.statements.length <= 2) {
    return stmt.statements.every(
      (inner) => ts.isReturnStatement(inner) || ts.isThrowStatement(inner)
    );
  }
  return false;
}

function replaceSpan(source: string, start: number, end: number, replacement: string): string {
  return source.slice(0, start) + replacement + source.slice(end);
}

function getLineNumber(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

export function discoverSourceFiles(projectDir: string): string[] {
  const results: string[] = [];

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!SOURCE_EXTENSIONS.has(ext)) continue;
        if (isTestFile(entry.name)) continue;
        results.push(fullPath);
      }
    }
  };

  walk(projectDir);
  return results.sort();
}

const FLIP_CONDITION_MAP = new Map<ts.SyntaxKind, string>([
  [ts.SyntaxKind.EqualsEqualsEqualsToken, '!=='],
  [ts.SyntaxKind.ExclamationEqualsEqualsToken, '==='],
  [ts.SyntaxKind.EqualsEqualsToken, '!='],
  [ts.SyntaxKind.ExclamationEqualsToken, '=='],
  [ts.SyntaxKind.AmpersandAmpersandToken, '||'],
  [ts.SyntaxKind.BarBarToken, '&&'],
  [ts.SyntaxKind.LessThanToken, '>='],
  [ts.SyntaxKind.GreaterThanEqualsToken, '<'],
  [ts.SyntaxKind.GreaterThanToken, '<='],
  [ts.SyntaxKind.LessThanEqualsToken, '>'],
]);

const OFF_BY_ONE_MAP = new Map<ts.SyntaxKind, string>([
  [ts.SyntaxKind.LessThanToken, '<='],
  [ts.SyntaxKind.LessThanEqualsToken, '<'],
  [ts.SyntaxKind.GreaterThanToken, '>='],
  [ts.SyntaxKind.GreaterThanEqualsToken, '>'],
]);

export function generateMutationsForSource(
  relFile: string,
  source: string,
  filterType?: BugType
): MutationCandidate[] {
  const candidates: MutationCandidate[] = [];
  const sf = ts.createSourceFile(
    relFile,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(relFile)
  );

  let counter = 0;

  const pushCandidate = (
    node: ts.Node,
    bugType: BugType,
    description: string,
    mutatedSource: string,
    posOverride?: number,
    endOverride?: number
  ) => {
    if (filterType && bugType !== filterType) return;
    if (mutatedSource === source) return;
    if (hasParseErrors(mutatedSource, relFile)) return;

    const startPos = posOverride ?? node.getStart(sf);
    const endPos = endOverride ?? node.getEnd();
    counter++;

    candidates.push({
      id: `${relFile}:${counter}:${bugType}`,
      file: relFile.replace(/\\/g, '/'),
      line: getLineNumber(sf, startPos),
      endLine: getLineNumber(sf, Math.max(startPos, endPos - 1)),
      bugType,
      description,
      functionName: getEnclosingFunctionName(node),
      originalSource: source,
      mutatedSource,
    });
  };

  const visit = (node: ts.Node) => {
    // 1. Flipped condition & 2. Off-by-one on BinaryExpression
    if (ts.isBinaryExpression(node)) {
      const opToken = node.operatorToken;
      const opKind = opToken.kind;

      // Flipped condition
      const flippedOp = FLIP_CONDITION_MAP.get(opKind);
      if (flippedOp) {
        const mutated = replaceSpan(
          source,
          opToken.getStart(sf),
          opToken.getEnd(),
          flippedOp
        );
        pushCandidate(
          node,
          'flipped-condition',
          `Changed '${opToken.getText(sf)}' to '${flippedOp}'`,
          mutated,
          opToken.getStart(sf),
          opToken.getEnd()
        );
      }

      // Off-by-one comparison
      const offByOneOp = OFF_BY_ONE_MAP.get(opKind);
      if (offByOneOp) {
        const mutated = replaceSpan(
          source,
          opToken.getStart(sf),
          opToken.getEnd(),
          offByOneOp
        );
        pushCandidate(
          node,
          'off-by-one',
          `Changed '${opToken.getText(sf)}' to '${offByOneOp}'`,
          mutated,
          opToken.getStart(sf),
          opToken.getEnd()
        );
      }

      // Off-by-one arithmetic (+ 1 <-> - 1)
      if (
        (opKind === ts.SyntaxKind.PlusToken || opKind === ts.SyntaxKind.MinusToken) &&
        ts.isNumericLiteral(node.right) &&
        node.right.text === '1'
      ) {
        const replacement = opKind === ts.SyntaxKind.PlusToken ? '-' : '+';
        const mutated = replaceSpan(
          source,
          opToken.getStart(sf),
          opToken.getEnd(),
          replacement
        );
        pushCandidate(
          node,
          'off-by-one',
          `Changed '${opToken.getText(sf)} 1' to '${replacement} 1'`,
          mutated,
          opToken.getStart(sf),
          opToken.getEnd()
        );
      }
    }

    // 1b. Flipped negation (!expr -> expr)
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken
    ) {
      const operandText = node.operand.getText(sf);
      const mutated = replaceSpan(source, node.getStart(sf), node.getEnd(), operandText);
      pushCandidate(
        node,
        'flipped-condition',
        'Removed boolean negation (!)',
        mutated
      );
    }

    // 3. Removed await
    if (ts.isAwaitExpression(node)) {
      const innerText = node.expression.getText(sf);
      const mutated = replaceSpan(source, node.getStart(sf), node.getEnd(), innerText);
      pushCandidate(node, 'removed-await', 'Removed await keyword', mutated);
    }

    // 4. Swapped arguments
    if (ts.isCallExpression(node) && node.arguments.length >= 2) {
      const first = node.arguments[0];
      const second = node.arguments[1];
      const firstText = first.getText(sf);
      const secondText = second.getText(sf);
      if (firstText !== secondText) {
        const mutated =
          source.slice(0, first.getStart(sf)) +
          secondText +
          source.slice(first.getEnd(), second.getStart(sf)) +
          firstText +
          source.slice(second.getEnd());
        pushCandidate(
          node,
          'swapped-arguments',
          `Swapped arguments (${firstText}, ${secondText})`,
          mutated
        );
      }
    }

    // 5. Removed check (guard if-return / if-throw without else)
    if (
      ts.isIfStatement(node) &&
      !node.elseStatement &&
      isGuardStatement(node.thenStatement) &&
      node.parent &&
      (ts.isBlock(node.parent) || ts.isCaseClause(node.parent) || ts.isDefaultClause(node.parent))
    ) {
      const start = node.getFullStart();
      const end = node.getEnd();
      // Preserve leading indentation/newline cleanly by replacing the statement body
      const leading = source.slice(start, node.getStart(sf));
      const newlineMatch = leading.match(/\r?\n[ \t]*$/);
      const removeStart = newlineMatch ? node.getStart(sf) - newlineMatch[0].length : node.getStart(sf);
      const mutated = replaceSpan(source, removeStart, end, '');
      pushCandidate(
        node,
        'removed-check',
        'Removed guard check (if ... return/throw)',
        mutated,
        node.getStart(sf),
        end
      );
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return candidates;
}

export function generateMutationsForProject(
  projectDir: string,
  filterType?: BugType
): MutationCandidate[] {
  const files = discoverSourceFiles(projectDir);
  const allCandidates: MutationCandidate[] = [];

  for (const fullPath of files) {
    const relFile = path.relative(projectDir, fullPath).replace(/\\/g, '/');
    let source: string;
    try {
      source = fs.readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }
    const candidates = generateMutationsForSource(relFile, source, filterType);
    allCandidates.push(...candidates);
  }

  return allCandidates;
}

/**
 * Deterministic Fisher-Yates shuffle when a seed is provided.
 */
export function shuffleCandidates<T>(items: T[], seed?: number): T[] {
  const result = items.slice();
  let state = seed ?? Math.floor(Math.random() * 0xffffffff);
  const nextRand = () => {
    // Mulberry32 PRNG
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
