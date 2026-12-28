import ts from 'typescript';
import type { BugType, Puzzle } from '@/data/puzzles';
import { makeSkippedSummary, type LoadedSourceFile, type ScanResult } from './codeScanner';

interface Candidate {
  file: string;
  line: number;
  bugType: BugType;
  bugLabel: string;
  description: string;
  functionName: string | null;
  originalSource: string;
  mutatedSource: string;
  originalLineText: string;
  mutatedLineText: string;
  removedLines?: string[];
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

const BUG_LABELS: Record<BugType, string> = {
  'flipped-condition': 'Flipped condition',
  'off-by-one': 'Off-by-one error',
  'removed-await': 'Removed await',
  'swapped-arguments': 'Swapped arguments',
  'removed-check': 'Removed check',
};

function getScriptKind(filePath: string): ts.ScriptKind {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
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
    if (ts.isFunctionDeclaration(curr) && curr.name) return curr.name.text;
    if (ts.isMethodDeclaration(curr) && ts.isIdentifier(curr.name)) return curr.name.text;
    if (ts.isFunctionExpression(curr) && curr.name) return curr.name.text;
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
  if (ts.isReturnStatement(stmt) || ts.isThrowStatement(stmt)) return true;
  if (ts.isBlock(stmt) && stmt.statements.length > 0 && stmt.statements.length <= 2) {
    return stmt.statements.every(
      (inner) => ts.isReturnStatement(inner) || ts.isThrowStatement(inner)
    );
  }
  return false;
}

function findCandidatesInFile(file: LoadedSourceFile): Candidate[] {
  const candidates: Candidate[] = [];
  const source = file.content;
  const origLines = source.split('\n');
  const sf = ts.createSourceFile(
    file.path,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(file.path)
  );

  const push = (
    node: ts.Node,
    bugType: BugType,
    description: string,
    mutatedSource: string,
    posOverride?: number,
    removedLines?: string[]
  ) => {
    if (mutatedSource === source) return;
    if (hasParseErrors(mutatedSource, file.path)) return;
    const pos = posOverride ?? node.getStart(sf);
    const line = sf.getLineAndCharacterOfPosition(pos).line + 1;
    const mutLines = mutatedSource.split('\n');
    candidates.push({
      file: file.path,
      line,
      bugType,
      bugLabel: BUG_LABELS[bugType],
      description,
      functionName: getEnclosingFunctionName(node),
      originalSource: source,
      mutatedSource,
      originalLineText: removedLines ? removedLines.join('\n') : (origLines[line - 1] ?? ''),
      mutatedLineText: removedLines ? '' : (mutLines[line - 1] ?? ''),
      removedLines,
    });
  };

  const replaceSpan = (start: number, end: number, text: string) =>
    source.slice(0, start) + text + source.slice(end);

  const visit = (node: ts.Node) => {
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken;
      const flipped = FLIP_CONDITION_MAP.get(op.kind);
      if (flipped) {
        push(
          node,
          'flipped-condition',
          `Changed '${op.getText(sf)}' to '${flipped}'`,
          replaceSpan(op.getStart(sf), op.getEnd(), flipped),
          op.getStart(sf)
        );
      }

      const offByOne = OFF_BY_ONE_MAP.get(op.kind);
      if (offByOne) {
        push(
          node,
          'off-by-one',
          `Changed '${op.getText(sf)}' to '${offByOne}'`,
          replaceSpan(op.getStart(sf), op.getEnd(), offByOne),
          op.getStart(sf)
        );
      }

      if (
        (op.kind === ts.SyntaxKind.PlusToken || op.kind === ts.SyntaxKind.MinusToken) &&
        ts.isNumericLiteral(node.right) &&
        node.right.text === '1'
      ) {
        const rep = op.kind === ts.SyntaxKind.PlusToken ? '-' : '+';
        push(
          node,
          'off-by-one',
          `Changed '${op.getText(sf)} 1' to '${rep} 1'`,
          replaceSpan(op.getStart(sf), op.getEnd(), rep),
          op.getStart(sf)
        );
      }
    }

    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      push(
        node,
        'flipped-condition',
        'Removed boolean negation (!)',
        replaceSpan(node.getStart(sf), node.getEnd(), node.operand.getText(sf))
      );
    }

    if (ts.isAwaitExpression(node)) {
      push(
        node,
        'removed-await',
        'Removed await keyword',
        replaceSpan(node.getStart(sf), node.getEnd(), node.expression.getText(sf))
      );
    }

    if (ts.isCallExpression(node) && node.arguments.length >= 2) {
      const a = node.arguments[0];
      const b = node.arguments[1];
      const aText = a.getText(sf);
      const bText = b.getText(sf);
      if (aText !== bText) {
        const mutated =
          source.slice(0, a.getStart(sf)) +
          bText +
          source.slice(a.getEnd(), b.getStart(sf)) +
          aText +
          source.slice(b.getEnd());
        push(node, 'swapped-arguments', `Swapped arguments (${aText}, ${bText})`, mutated);
      }
    }

    if (
      ts.isIfStatement(node) &&
      !node.elseStatement &&
      isGuardStatement(node.thenStatement) &&
      node.parent &&
      (ts.isBlock(node.parent) || ts.isCaseClause(node.parent) || ts.isDefaultClause(node.parent))
    ) {
      const start = node.getStart(sf);
      const end = node.getEnd();
      const leading = source.slice(node.getFullStart(), start);
      const nl = leading.match(/\r?\n[ \t]*$/);
      const rmStart = nl ? start - nl[0].length : start;
      const lineStart = source.lastIndexOf('\n', start - 1) + 1;
      const removedBlockText = source.slice(lineStart, end).replace(/\r/g, '');
      const removedLines = removedBlockText.split('\n');
      push(
        node,
        'removed-check',
        'Removed safety check (if ... return/throw)',
        replaceSpan(rmStart, end, ''),
        start,
        removedLines
      );
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return candidates;
}

/**
 * Generates neutral plain-English explanations for every line of user code
 * without revealing which line contains the planted bug.
 */
function buildNeutralLineExplanations(code: string): Record<number, string> {
  const out: Record<number, string> = {};
  const lines = code.split('\n');
  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const t = raw.trim();
    if (!t) {
      out[lineNum] = 'Blank spacing line to make the code easier to read.';
    } else if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) {
      out[lineNum] = 'A note written for humans — the app ignores this line.';
    } else if (t.startsWith('import ')) {
      out[lineNum] = 'Brings in a helper or tool from another file.';
    } else if (t.startsWith('export interface ') || t.startsWith('interface ') || t.startsWith('export type ') || t.startsWith('type ')) {
      out[lineNum] = 'Describes the shape of data this file works with.';
    } else if (t.startsWith('export async function ') || t.startsWith('async function ')) {
      out[lineNum] = 'Starts a task that can wait for slow steps (like network requests).';
    } else if (t.startsWith('export function ') || t.startsWith('function ')) {
      out[lineNum] = 'Starts a reusable step (function) in your app.';
    } else if (t.startsWith('if ') || t.startsWith('if(') || t.startsWith('else if')) {
      out[lineNum] = 'Checks a rule before deciding what to do next.';
    } else if (t.startsWith('for ') || t.startsWith('for(') || t.startsWith('while ')) {
      out[lineNum] = 'Repeats the steps inside it multiple times.';
    } else if (t.startsWith('throw ')) {
      out[lineNum] = 'Stops early and reports an error.';
    } else if (t.startsWith('return ')) {
      out[lineNum] = 'Sends a result back from this step.';
    } else if (t.startsWith('const ') || t.startsWith('let ') || t.startsWith('var ')) {
      out[lineNum] = 'Stores a value so the lines below can use it.';
    } else if (t === '}' || t === '});' || t === '};' || t === ');') {
      out[lineNum] = 'Closes the block above.';
    } else {
      out[lineNum] = 'Runs part of the logic in this file.';
    }
  });
  return out;
}

function getPlainStory(bugType: BugType): {
  shouldDo: string;
  goingWrong: string;
  whatBroke: string;
  whyItMatters: string;
  howToFix: string;
} {
  switch (bugType) {
    case 'flipped-condition':
      return {
        shouldDo: 'Make the right yes/no decision when checking a rule or comparison.',
        goingWrong: 'One decision in this file is flipped backwards, so it picks the opposite path.',
        whatBroke: 'A comparison or yes/no check was flipped to its opposite.',
        whyItMatters: 'Flipped rules quietly let wrong actions happen or block valid users without crashing.',
        howToFix: 'Restore the original comparison operator shown in the diff.',
      };
    case 'off-by-one':
      return {
        shouldDo: 'Stop at the exact right number or list position.',
        goingWrong: 'A calculation or boundary is off by 1 — going one step too far or stopping one step short.',
        whatBroke: 'A boundary check (< vs <=) or + 1 / - 1 adjustment was shifted by one.',
        whyItMatters: 'Off-by-one bugs cause duplicate items, skipped items, or slightly wrong totals.',
        howToFix: 'Restore the original boundary or offset shown in the diff.',
      };
    case 'removed-await':
      return {
        shouldDo: 'Wait for a slow step to finish before using its result.',
        goingWrong: 'A step stopped waiting (await), so later code may receive a "still loading" placeholder instead of real data.',
        whatBroke: 'An await keyword was removed from an async call.',
        whyItMatters: 'Using unfinished data can cause weird "NaN" values, blank screens, or silent failures.',
        howToFix: 'Put await back in front of the async call.',
      };
    case 'swapped-arguments':
      return {
        shouldDo: 'Pass values into a helper in the exact order it expects.',
        goingWrong: 'Two values passed to a helper were swapped around.',
        whatBroke: 'The first two inputs to a function call were reversed.',
        whyItMatters: 'When two inputs look similar (like two names or two accounts), the app can do the right work on the wrong targets.',
        howToFix: 'Swap those two inputs back into their original order.',
      };
    case 'removed-check':
      return {
        shouldDo: 'Check for bad or risky situations before continuing.',
        goingWrong: 'A safety guard check was deleted, so the code now keeps going even when it should stop.',
        whatBroke: 'A safety check (if ... return/throw) was removed.',
        whyItMatters: 'Without guard checks, invalid inputs can corrupt data or trigger confusing errors later.',
        howToFix: 'Restore the missing safety check right above the affected line.',
      };
  }
}

function buildSnippetWindow(source: string, bugLine: number): { code: string; shiftedBugLine: number; lineOffset: number } {
  const lines = source.split('\n');
  if (lines.length <= 45) {
    return { code: source, shiftedBugLine: bugLine, lineOffset: 0 };
  }
  const start = Math.max(0, bugLine - 18);
  const end = Math.min(lines.length, bugLine + 17);
  return {
    code: lines.slice(start, end).join('\n'),
    shiftedBugLine: bugLine - start,
    lineOffset: start,
  };
}

/**
 * Picks one realistic AST mutation from the user's loaded browser files.
 * Throws a friendly error if no suitable bug can be planted.
 */
export function plantBugInBrowser(scan: ScanResult): Puzzle {
  const allCandidates: Candidate[] = [];
  for (const file of scan.files) {
    try {
      allCandidates.push(...findCandidatesInFile(file));
    } catch {
      // skip unparseable file
    }
  }

  if (allCandidates.length === 0) {
    throw new Error(
      'No suitable bug could be planted in these files. Try code with conditions (if/===), loops, async/await, or function calls with 2+ arguments.'
    );
  }

  const chosen = allCandidates[Math.floor(Math.random() * allCandidates.length)];
  const snippet = buildSnippetWindow(chosen.mutatedSource, chosen.line);
  const story = getPlainStory(chosen.bugType);
  const regionHint = chosen.functionName
    ? `Look inside "${chosen.functionName}"`
    : `Look near line ${snippet.shiftedBugLine}`;

  return {
    id: `custom-${Date.now()}`,
    title: 'Your Code Challenge',
    beginnerTitle: `Bug in ${chosen.file.split('/').pop()}`,
    file: chosen.file,
    bugType: chosen.bugType,
    bugLabel: chosen.bugLabel,
    difficulty: 'Standard',
    summary: `We planted one ${chosen.bugLabel.toLowerCase()} in your local copy of ${scan.sourceLabel}. Not verified by tests.`,
    failingTest: 'Not verified by tests (browser-only scan)',
    failingOutput: `Planted a ${chosen.bugLabel.toLowerCase()} inside ${chosen.file} — find the changed line!`,
    code: snippet.code,
    bugLine: snippet.shiftedBugLine,
    fixedLine: chosen.originalLineText,
    brokenLine: chosen.mutatedLineText,
    removedLines: chosen.removedLines,
    hints: [
      `Category: ${chosen.bugLabel} (${chosen.bugType})`,
      regionHint,
      `Check lines ${Math.max(1, snippet.shiftedBugLine - 2)}–${snippet.shiftedBugLine + 2}.`,
    ],
    explanation: `${chosen.description}. This puzzle was generated purely in your browser and was not verified by running tests.`,
    shouldDo: story.shouldDo,
    goingWrong: story.goingWrong,
    lineExplanations: buildNeutralLineExplanations(snippet.code),
    beginnerHints: [
      `Gentle clue: look for a "${chosen.bugLabel.toLowerCase()}" mistake.`,
      regionHint + '.',
      `Look closely at line ${snippet.shiftedBugLine}!`,
    ],
    whatBroke: story.whatBroke,
    whyItMatters: story.whyItMatters,
    howToFix: story.howToFix,
    aiPrompt: `In ${chosen.file} (around line ${chosen.line}), I'm practicing spotting a ${chosen.bugLabel.toLowerCase()} bug: ${chosen.description}. Can you explain in plain English why this bug matters and how to prevent it with a test?`,
    isCustom: true,
    unverified: true,
    skippedSummary: makeSkippedSummary(scan),
  };
}
