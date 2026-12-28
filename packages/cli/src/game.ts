import { BUG_TYPE_LABELS, type MutationCandidate } from './types.js';

export interface ParsedGuess {
  file: string;
  line: number;
}

export function normalizePath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Parses guesses like:
 * - "src/cart.ts:14"
 * - "src/cart.ts 14"
 * - "./src/cart.ts:14"
 */
export function parseGuess(input: string): ParsedGuess | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const colonMatch = trimmed.match(/^(.+?):(\d+)$/);
  if (colonMatch) {
    const line = Number.parseInt(colonMatch[2], 10);
    if (line >= 1) {
      return { file: normalizePath(colonMatch[1]), line };
    }
  }

  const spaceMatch = trimmed.match(/^(.+?)\s+(\d+)$/);
  if (spaceMatch) {
    const line = Number.parseInt(spaceMatch[2], 10);
    if (line >= 1) {
      return { file: normalizePath(spaceMatch[1]), line };
    }
  }

  return null;
}

export function isCorrectGuess(guess: ParsedGuess, target: MutationCandidate): {
  correct: boolean;
  fileMatch: boolean;
  distance: number;
} {
  const guessFile = normalizePath(guess.file).toLowerCase();
  const targetFile = normalizePath(target.file).toLowerCase();
  const fileMatch =
    guessFile === targetFile ||
    targetFile.endsWith(`/${guessFile}`);

  if (!fileMatch) {
    return { correct: false, fileMatch: false, distance: Number.POSITIVE_INFINITY };
  }

  const lineDistance =
    guess.line < target.line
      ? target.line - guess.line
      : guess.line > target.endLine
        ? guess.line - target.endLine
        : 0;

  return {
    correct: lineDistance <= 1,
    fileMatch: true,
    distance: lineDistance,
  };
}

export function getHint(candidate: MutationCandidate, hintNumber: number): string {
  switch (hintNumber) {
    case 1:
      return `Hint 1/4 — Bug category: ${BUG_TYPE_LABELS[candidate.bugType]} (${candidate.bugType})`;
    case 2:
      return `Hint 2/4 — Affected file: ${candidate.file}`;
    case 3:
      return candidate.functionName
        ? `Hint 3/4 — Look inside function '${candidate.functionName}'`
        : `Hint 3/4 — Look near top-level code around line ~${Math.max(1, Math.floor(candidate.line / 10) * 10)}`;
    case 4: {
      const start = Math.max(1, candidate.line - 3);
      const end = candidate.endLine + 3;
      return `Hint 4/4 — Line range: ${start}–${end}`;
    }
    default:
      return 'No more hints available! Guess file:line or type "give up".';
  }
}

export function calculateScore(params: {
  solved: boolean;
  elapsedSeconds: number;
  hintsUsed: number;
  wrongGuesses: number;
}): number {
  if (!params.solved) return 0;
  const timePenalty = Math.min(500, Math.floor(params.elapsedSeconds * 2));
  const hintPenalty = params.hintsUsed * 150;
  const wrongPenalty = params.wrongGuesses * 50;
  return Math.max(50, 1000 - timePenalty - hintPenalty - wrongPenalty);
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}
