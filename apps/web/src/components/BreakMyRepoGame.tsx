'use client';

import { useEffect, useMemo, useState } from 'react';
import { PUZZLES, type Puzzle } from '@/data/puzzles';
import OwnCodeUploader from './OwnCodeUploader';

type GameMode = 'beginner' | 'expert';
type ActiveView = 'game' | 'upload' | 'planting';

interface PuzzleRecord {
  solved: boolean;
  gaveUp: boolean;
  elapsedSec: number;
  hintsUsed: number;
  wrongGuesses: number;
  score: number;
}

const WALKTHROUGH_STEPS = [
  {
    step: 1,
    badge: 'Step 1 of 3',
    title: 'Read what the app should do',
    body: 'Every puzzle starts with a short everyday story — no coding jargon required.',
    accent: 'emerald',
    icon: '✓',
  },
  {
    step: 2,
    badge: 'Step 2 of 3',
    title: 'See what is going wrong',
    body: 'Spot the real-life problem users are hitting, like getting locked out or seeing a wrong price.',
    accent: 'rose',
    icon: '!',
  },
  {
    step: 3,
    badge: 'Step 3 of 3',
    title: 'Tap any line to read & pick it',
    body: 'Tap any line of code to read what it does in plain English. Think it’s the broken one? Tap "This line looks broken!"',
    accent: 'amber',
    icon: '▸',
  },
] as const;

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * Returns accepted 1-indexed line numbers for a puzzle.
 * For "removed-check" puzzles (where lines were deleted from the broken copy),
 * the gap can sit on a blank line or at the end of a block, so accept the
 * nearest non-blank line above, the nearest non-blank line below, and any
 * blank lines between them (plus puzzle.bugLine itself).
 */
function getAcceptedLines(puzzle: Puzzle, lines: string[]): Set<number> {
  if (puzzle.bugType !== 'removed-check') {
    return new Set([puzzle.bugLine]);
  }
  const accepted = new Set<number>([puzzle.bugLine]);
  const anchor = Math.min(Math.max(1, puzzle.bugLine), Math.max(1, lines.length));
  accepted.add(anchor);

  // If the anchor itself is non-blank, search upward from anchor - 1 and downward from anchor
  // If blank, expand outward in both directions until hitting a non-blank line.
  const isBlank = (lineNum: number) => (lines[lineNum - 1] ?? '').trim() === '';

  let up = isBlank(anchor) ? anchor - 1 : anchor - 1;
  while (up >= 1 && isBlank(up)) {
    accepted.add(up);
    up--;
  }
  if (up >= 1) {
    accepted.add(up);
  }

  let down = isBlank(anchor) ? anchor + 1 : anchor;
  if (!isBlank(anchor)) {
    // Check if blank lines sit immediately below the anchor (gap after anchor)
    if (anchor + 1 <= lines.length && isBlank(anchor + 1)) {
      down = anchor + 1;
      while (down <= lines.length && isBlank(down)) {
        accepted.add(down);
        down++;
      }
      if (down <= lines.length) {
        accepted.add(down);
      }
    }
  } else {
    while (down <= lines.length && isBlank(down)) {
      accepted.add(down);
      down++;
    }
    if (down <= lines.length) {
      accepted.add(down);
    }
  }

  return accepted;
}

/**
 * Safely renders inline backtick code spans as React <code> elements
 * without ever using dangerouslySetInnerHTML.
 */
function renderInlineCode(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={i}
          className="font-mono text-[0.9em] bg-[#191c24] text-amber-200 px-1.5 py-0.5 rounded border border-[#2d3344]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function computeScore(params: {
  solved: boolean;
  elapsedSec: number;
  hintsUsed: number;
  wrongGuesses: number;
}): number {
  if (!params.solved) return 0;
  const timePenalty = Math.min(500, params.elapsedSec * 2);
  const hintPenalty = params.hintsUsed * 150;
  const wrongPenalty = params.wrongGuesses * 50;
  return Math.max(50, 1000 - timePenalty - hintPenalty - wrongPenalty);
}

function buildShareText(
  puzzle: Puzzle,
  record: PuzzleRecord,
  allRecords: Record<string, PuzzleRecord>,
  totalBuiltIn: number
): string {
  const completedCount = Object.values(allRecords).filter((r) => r.solved).length;
  const totalScore = Object.values(allRecords).reduce((sum, r) => sum + r.score, 0);
  const badge = record.solved
    ? record.hintsUsed === 0 && record.wrongGuesses === 0
      ? '🎯'
      : '✅'
    : '💀';
  const hintDots = '💡'.repeat(record.hintsUsed) || 'No hints';
  return [
    `Break My Repo ${badge} — "${puzzle.title}"`,
    `Score: ${record.score} | Time: ${formatTime(record.elapsedSec)} | ${hintDots}`,
    `Wrong guesses: ${record.wrongGuesses} | Progress: ${completedCount}/${totalBuiltIn} (${totalScore} pts)`,
  ].join('\n');
}

export default function BreakMyRepoGame() {
  const [mode, setMode] = useState<GameMode>('beginner');
  const [view, setView] = useState<ActiveView>('game');
  const [showWalkthrough, setShowWalkthrough] = useState(true);
  const [walkthroughStep, setWalkthroughStep] = useState(0);

  const [customPuzzle, setCustomPuzzle] = useState<Puzzle | null>(null);
  const [usingCustom, setUsingCustom] = useState(false);

  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const [manualLine, setManualLine] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [wrongLines, setWrongLines] = useState<number[]>([]);
  const [records, setRecords] = useState<Record<string, PuzzleRecord>>({});
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'neutral' | 'warn' | 'error' | 'success';
    text: string;
  } | null>(null);
  const [shakeTick, setShakeTick] = useState(0);
  const [wrapCode, setWrapCode] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const puzzle = usingCustom && customPuzzle ? customPuzzle : PUZZLES[activeIndex];
  const currentRecord = records[puzzle.id];
  const isFinished = Boolean(currentRecord);
  const lines = useMemo(() => puzzle.code.split('\n'), [puzzle.code]);
  const acceptedLines = useMemo(() => getAcceptedLines(puzzle, lines), [puzzle, lines]);

  const solvedCount = useMemo(
    () => PUZZLES.filter((p) => records[p.id]?.solved).length,
    [records]
  );
  const totalScore = useMemo(
    () => PUZZLES.reduce((sum, p) => sum + (records[p.id]?.score ?? 0), 0),
    [records]
  );

  const isBeginner = mode === 'beginner';
  const activeHints = isBeginner ? puzzle.beginnerHints : puzzle.hints;
  const tappedLineMeaning =
    selectedLine !== null
      ? puzzle.lineExplanations[selectedLine] ??
        'A blank spacing line that makes the code easier to read.'
      : null;

  // Live timer runs ONLY in Expert mode while in the active game view
  useEffect(() => {
    if (isBeginner || isFinished || view !== 'game') return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeIndex, isBeginner, isFinished, view, usingCustom]);

  const resetRoundState = () => {
    setSelectedLine(null);
    setManualLine('');
    setElapsedSec(0);
    setHintsUsed(0);
    setWrongLines([]);
    setStatusMessage(null);
    setCopiedShare(false);
    setCopiedPrompt(false);
  };

  const switchPuzzle = (index: number) => {
    setUsingCustom(false);
    setActiveIndex(index);
    setView('game');
    resetRoundState();
  };

  const handleModeSwitch = (nextMode: GameMode) => {
    setMode(nextMode);
    setStatusMessage(null);
    setCopiedPrompt(false);
    setCopiedShare(false);
    if (nextMode === 'beginner') {
      setShowWalkthrough(false);
    }
  };

  const handleCustomPuzzleReady = (nextPuzzle: Puzzle) => {
    setCustomPuzzle(nextPuzzle);
    setUsingCustom(true);
    setView('game');
    setShowWalkthrough(false);
    resetRoundState();
  };

  const handleSelectLine = (lineNum: number) => {
    if (isFinished) return;
    setSelectedLine(lineNum);
    setManualLine(String(lineNum));
    setStatusMessage(null);
  };

  const handleGuess = () => {
    if (isFinished) return;
    const parsed = Number.parseInt(manualLine, 10);
    const guessLine = selectedLine ?? (Number.isFinite(parsed) ? parsed : null);

    if (!guessLine || guessLine < 1 || guessLine > lines.length) {
      setStatusMessage({
        tone: 'warn',
        text: isBeginner
          ? `Tap any line from 1 to ${lines.length} first.`
          : `Pick a line between 1 and ${lines.length} to investigate.`,
      });
      return;
    }

    if (acceptedLines.has(guessLine)) {
      const score = computeScore({
        solved: true,
        elapsedSec,
        hintsUsed,
        wrongGuesses: wrongLines.length,
      });
      const rec: PuzzleRecord = {
        solved: true,
        gaveUp: false,
        elapsedSec,
        hintsUsed,
        wrongGuesses: wrongLines.length,
        score,
      };
      setRecords((prev) => ({ ...prev, [puzzle.id]: rec }));
      setStatusMessage({
        tone: 'success',
        text: isBeginner
          ? `You found it near line ${puzzle.bugLine}! Great spot.`
          : `Direct hit on line ${guessLine}! Bug neutralized.`,
      });
      return;
    }

    const updatedWrong = wrongLines.includes(guessLine)
      ? wrongLines
      : [...wrongLines, guessLine];
    setWrongLines(updatedWrong);
    setShakeTick((t) => t + 1);
    const distance = Math.abs(guessLine - puzzle.bugLine);
    setStatusMessage({
      tone: 'error',
      text: isBeginner
        ? distance <= 2
          ? `Close! Line ${guessLine} isn’t it, but you are very warm — look just above or below it.`
          : `Not line ${guessLine} — that line is doing its job fine. Tap another line or grab a hint!`
        : distance <= 2
          ? `Line ${guessLine} is very warm — you're within 2 lines of the bug! (-50 pts)`
          : `Line ${guessLine} looks clean. Keep scanning! (-50 pts)`,
    });
  };

  const handleHint = () => {
    if (isFinished) return;
    if (hintsUsed >= activeHints.length) return;
    setHintsUsed((h) => h + 1);
  };

  const handleGiveUp = () => {
    if (isFinished) return;
    const rec: PuzzleRecord = {
      solved: false,
      gaveUp: true,
      elapsedSec,
      hintsUsed,
      wrongGuesses: wrongLines.length,
      score: 0,
    };
    setRecords((prev) => ({ ...prev, [puzzle.id]: rec }));
    setSelectedLine(puzzle.bugLine);
    setStatusMessage({
      tone: 'warn',
      text: isBeginner
        ? `No problem! The broken spot is line ${puzzle.bugLine}. Read the simple breakdown below.`
        : `Bug revealed at line ${puzzle.bugLine}.`,
    });
  };

  const handleRetryPuzzle = () => {
    setRecords((prev) => {
      const next = { ...prev };
      delete next[puzzle.id];
      return next;
    });
    resetRoundState();
  };

  const handleCopyShare = async () => {
    if (!currentRecord) return;
    const text = buildShareText(puzzle, currentRecord, records, PUZZLES.length);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2200);
    } catch {
      setStatusMessage({ tone: 'warn', text: 'Clipboard unavailable — copy from the card.' });
    }
  };

  const handleCopyAiPrompt = async () => {
    try {
      await navigator.clipboard.writeText(puzzle.aiPrompt);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2400);
    } catch {
      setStatusMessage({ tone: 'warn', text: 'Could not copy automatically — select the prompt text.' });
    }
  };

  const displayTime = currentRecord ? currentRecord.elapsedSec : elapsedSec;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="border-b border-[#252936] bg-[#0c0d10]/95 backdrop-blur-sm sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 min-h-16 py-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center font-mono text-amber-400 font-bold text-sm shrink-0">
              {'!>'}
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-[#eef0f6] truncate">
                Break My Repo
              </h1>
              <p className="text-[11px] text-[#8b92a8] hidden sm:block">
                Spot the broken line · Zero uploads · Browser only
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setView(view === 'upload' ? 'game' : 'upload')}
              className={`min-h-[38px] px-3 rounded-xl text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
                view === 'upload'
                  ? 'bg-cyan-500 text-[#0c0d10] border-cyan-400'
                  : 'bg-[#13151b] hover:bg-[#191c24] text-cyan-300 border-cyan-500/35'
              }`}
            >
              {view === 'upload' ? '← Puzzles' : 'Own code'}
            </button>

            {/* Beginner / Expert Mode Switch */}
            <div
              role="group"
              aria-label="Game mode"
              className="inline-flex rounded-xl bg-[#13151b] border border-[#252936] p-1"
            >
              <button
                type="button"
                onClick={() => handleModeSwitch('beginner')}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[34px] ${
                  isBeginner
                    ? 'bg-emerald-500 text-[#0c0d10]'
                    : 'text-[#8b92a8] hover:text-[#eef0f6]'
                }`}
              >
                Beginner
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('expert')}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[34px] ${
                  !isBeginner
                    ? 'bg-amber-500 text-[#0c0d10]'
                    : 'text-[#8b92a8] hover:text-[#eef0f6]'
                }`}
              >
                Expert
              </button>
            </div>

            {!isBeginner && (
              <div className="hidden sm:block text-right font-mono text-xs pl-1">
                <div className="text-[10px] uppercase tracking-wider text-[#8b92a8]">Session</div>
                <div className="text-[#eef0f6] font-semibold">
                  {solvedCount}/{PUZZLES.length} · <span className="text-amber-400">{totalScore}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-5 sm:space-y-6">
        {view === 'upload' ? (
          <OwnCodeUploader
            isBeginner={isBeginner}
            onStartPlanting={() => setView('planting')}
            onPuzzleReady={handleCustomPuzzleReady}
            onCancel={() => setView('game')}
          />
        ) : view === 'planting' ? (
          <section
            aria-label="Planting bug"
            className="view-enter rounded-2xl border border-amber-500/35 bg-[#13151b] px-6 py-16 text-center space-y-4 shadow-2xl shadow-black/40"
          >
            <div className="planting-pulse mx-auto w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-3xl">
              🪲
            </div>
            <h2 className="text-2xl font-bold text-[#eef0f6]">Planting one realistic bug...</h2>
            <p className="text-sm text-[#9aa2ba] max-w-md mx-auto">
              Parsing your JavaScript/TypeScript right inside your browser. No files left your device.
            </p>
            <div className="mx-auto max-w-xs h-2 rounded-full bg-[#191c24] overflow-hidden">
              <div className="planting-bar h-full rounded-full bg-amber-500" />
            </div>
          </section>
        ) : (
          <div className="view-enter space-y-5 sm:space-y-6">
            {/* 3-Step Visual Walkthrough (Beginner Mode) */}
            {isBeginner && showWalkthrough && (
              <section
                aria-label="How to play walkthrough"
                className="view-enter rounded-2xl border border-emerald-500/30 bg-[#13151b] p-4 sm:p-6 space-y-4 shadow-xl shadow-black/30"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                      Quick 3-step guide
                    </p>
                    <h2 className="text-xl sm:text-2xl font-bold text-[#eef0f6] mt-0.5">
                      You don’t need to know code to play
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowWalkthrough(false)}
                    className="text-xs font-medium text-[#8b92a8] hover:text-[#eef0f6] px-2.5 py-1.5 rounded-lg border border-[#252936] cursor-pointer shrink-0"
                  >
                    Skip
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {WALKTHROUGH_STEPS.map((item, idx) => {
                    const isActive = idx === walkthroughStep;
                    const badgeColor =
                      item.accent === 'emerald'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        : item.accent === 'rose'
                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/35';
                    return (
                      <button
                        key={item.step}
                        type="button"
                        onClick={() => setWalkthroughStep(idx)}
                        className={`text-left rounded-xl border p-4 transition-all cursor-pointer ${
                          isActive
                            ? 'bg-[#191c24] border-emerald-500/50 ring-1 ring-emerald-500/20'
                            : 'bg-[#0f1116] border-[#252936] opacity-85 hover:opacity-100'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 mb-2">
                          <span
                            className={`w-7 h-7 rounded-full border flex items-center justify-center font-bold text-sm shrink-0 ${badgeColor}`}
                          >
                            {item.icon}
                          </span>
                          <span className="text-xs font-semibold text-[#8b92a8]">{item.badge}</span>
                        </div>
                        <h3 className="text-base font-bold text-[#eef0f6]">{item.title}</h3>
                        <p className="text-sm text-[#a6adc4] mt-1 leading-relaxed">{item.body}</p>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div>
                    {walkthroughStep > 0 && (
                      <button
                        type="button"
                        onClick={() => setWalkthroughStep((s) => s - 1)}
                        className="min-h-[44px] px-4 rounded-xl bg-[#191c24] border border-[#252936] text-sm font-semibold text-[#eef0f6] cursor-pointer"
                      >
                        Back
                      </button>
                    )}
                  </div>
                  {walkthroughStep < WALKTHROUGH_STEPS.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => setWalkthroughStep((s) => s + 1)}
                      className="min-h-[44px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#0c0d10] text-sm font-bold cursor-pointer"
                    >
                      Next step →
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowWalkthrough(false)}
                      className="min-h-[44px] px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#0c0d10] text-sm font-bold cursor-pointer"
                    >
                      Got it — start playing!
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* Intro Strip */}
            <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="space-y-1.5 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2.5">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-400">
                    {isBeginner ? 'Beginner Mode · No timer · No penalties' : 'Expert Mode · 5 Case Files'}
                  </p>
                  {puzzle.unverified && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300">
                      Not verified by tests
                    </span>
                  )}
                  {isBeginner && !showWalkthrough && (
                    <button
                      type="button"
                      onClick={() => {
                        setWalkthroughStep(0);
                        setShowWalkthrough(true);
                      }}
                      className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 underline underline-offset-2 cursor-pointer"
                    >
                      How to play
                    </button>
                  )}
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#eef0f6]">
                  {isBeginner ? puzzle.beginnerTitle : 'One realistic bug broke the tests. Spot the line.'}
                </h2>
                {puzzle.skippedSummary && (
                  <p className="text-xs text-[#8b92a8]">{puzzle.skippedSummary}</p>
                )}
              </div>
            </section>

            {/* Mobile Compact Puzzle Selector (<640px) — keeps code high above the fold */}
            <div className="sm:hidden flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous puzzle"
                onClick={() => switchPuzzle((activeIndex - 1 + PUZZLES.length) % PUZZLES.length)}
                className="min-h-[42px] w-11 rounded-xl border border-[#252936] bg-[#13151b] text-[#eef0f6] font-bold text-sm cursor-pointer shrink-0"
              >
                ‹
              </button>
              <label htmlFor="mobile-puzzle-select" className="sr-only">
                Select puzzle
              </label>
              <select
                id="mobile-puzzle-select"
                value={usingCustom ? 'custom' : String(activeIndex)}
                onChange={(e) => {
                  if (e.target.value !== 'custom') {
                    switchPuzzle(Number.parseInt(e.target.value, 10));
                  }
                }}
                className="flex-1 min-w-0 min-h-[42px] rounded-xl border border-[#252936] bg-[#13151b] px-3 text-sm font-semibold text-[#eef0f6] focus:border-emerald-500/60 focus:outline-none"
              >
                {usingCustom && (
                  <option value="custom">Your code: {puzzle.beginnerTitle}</option>
                )}
                {PUZZLES.map((p, idx) => {
                  const rec = records[p.id];
                  const mark = rec ? (rec.solved ? ' ✓' : ' •') : '';
                  const label = isBeginner ? p.beginnerTitle : p.title;
                  return (
                    <option key={p.id} value={String(idx)}>
                      {idx + 1}. {label}{mark}
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                aria-label="Next puzzle"
                onClick={() => switchPuzzle((activeIndex + 1) % PUZZLES.length)}
                className="min-h-[42px] w-11 rounded-xl border border-[#252936] bg-[#13151b] text-[#eef0f6] font-bold text-sm cursor-pointer shrink-0"
              >
                ›
              </button>
            </div>

            {/* Desktop/Tablet Puzzle Tabs (>=640px) */}
            <nav
              aria-label="Puzzle selector"
              className="hidden sm:grid sm:grid-cols-3 lg:grid-cols-5 gap-2.5"
            >
              {PUZZLES.map((p, idx) => {
                const rec = records[p.id];
                const active = !usingCustom && idx === activeIndex;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => switchPuzzle(idx)}
                    className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer min-h-[60px] ${
                      active
                        ? isBeginner
                          ? 'bg-[#191c24] border-emerald-500/60 shadow-[0_0_0_1px_rgba(16,185,129,0.2)]'
                          : 'bg-[#191c24] border-amber-500/60 shadow-[0_0_0_1px_rgba(245,158,11,0.2)]'
                        : 'bg-[#13151b] border-[#252936] hover:border-[#373d52]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="text-[11px] font-semibold text-[#8b92a8]">
                        Puzzle {idx + 1}
                        {!isBeginner ? ` · ${p.difficulty}` : ''}
                      </span>
                      {rec ? (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            rec.solved
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {isBeginner ? (rec.solved ? 'Done' : 'Seen') : rec.solved ? `${rec.score}` : 'MISS'}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-sm font-semibold text-[#eef0f6] leading-snug">
                      {isBeginner ? p.beginnerTitle : p.title}
                    </div>
                  </button>
                );
              })}
            </nav>

            {/* Beginner Story Cards */}
            {isBeginner && (
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
                  <div className="text-xs font-bold uppercase tracking-wider text-emerald-400 mb-1">
                    1. What the app should do
                  </div>
                  <p className="text-sm sm:text-base text-[#eef0f6] leading-relaxed">
                    {puzzle.shouldDo}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.06] p-4">
                  <div className="text-xs font-bold uppercase tracking-wider text-rose-400 mb-1">
                    2. What’s going wrong
                  </div>
                  <p className="text-sm sm:text-base text-[#eef0f6] leading-relaxed">
                    {puzzle.goingWrong}
                  </p>
                </div>
              </section>
            )}

            {/* Main Split Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-5 items-start">
              {/* Code Viewer Card */}
              <section
                key={puzzle.id}
                className={`view-enter rounded-2xl border bg-[#13151b] overflow-hidden shadow-2xl shadow-black/40 ${
                  currentRecord?.solved ? 'celebrate-card border-emerald-500/50' : 'border-[#252936]'
                }`}
              >
                {/* File Header */}
                <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#191c24] border-b border-[#252936]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80 shrink-0" />
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80 shrink-0" />
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80 shrink-0" />
                    <span className="font-mono text-xs sm:text-sm text-[#eef0f6] truncate ml-1">
                      {puzzle.file}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setWrapCode((w) => !w)}
                      className="text-[11px] font-mono px-2 py-1 rounded-md border border-[#2d3344] bg-[#13151b] text-[#a6adc4] hover:text-[#eef0f6] cursor-pointer"
                    >
                      {wrapCode ? 'Scroll' : 'Wrap'}
                    </button>
                    {isBeginner ? (
                      <span className="text-xs font-medium text-emerald-400 shrink-0">
                        {isFinished
                          ? currentRecord?.solved
                            ? '✓ Solved'
                            : 'Revealed'
                          : '3. Tap any line'}
                      </span>
                    ) : (
                      <div className="font-mono text-xs text-amber-400 shrink-0 tabular-nums">
                        ⏱ {formatTime(displayTime)}
                      </div>
                    )}
                  </div>
                </div>

                {/* Expert-only failing test banner */}
                {!isBeginner && (
                  <div className="px-4 py-3 bg-rose-500/[0.08] border-b border-rose-500/20 flex flex-col gap-1">
                    <div className="flex items-center gap-2 font-mono text-xs font-semibold text-rose-400">
                      <span>{puzzle.unverified ? 'CUSTOM' : 'FAIL'}</span>
                      <span className="text-[#eef0f6]/90 font-normal truncate">{puzzle.failingTest}</span>
                    </div>
                    <p className="font-mono text-[11px] sm:text-xs text-rose-300/90 break-words">
                      {puzzle.failingOutput}
                    </p>
                  </div>
                )}

                {/* Interactive Code Lines (rendered safely as plain text nodes, never HTML) */}
                {!wrapCode && (
                  <div className="sm:hidden flex items-center justify-end px-3 pt-2 text-[11px] font-mono text-[#7f87a0]">
                    Swipe → to see full lines
                  </div>
                )}
                <div className={`code-scroll py-3 ${wrapCode ? 'overflow-x-hidden' : 'overflow-x-auto'}`}>
                  <table className="w-full border-collapse font-mono text-[12px] sm:text-[13px] leading-7">
                    <tbody>
                      {lines.map((lineText, idx) => {
                        const lineNum = idx + 1;
                        const isSelected = selectedLine === lineNum;
                        const isWrong = wrongLines.includes(lineNum);
                        const isBugReveal = isFinished && lineNum === puzzle.bugLine;

                        let rowBg = 'hover:bg-white/[0.05]';
                        let numColor = 'text-[#6c7490]';
                        let marker = '';

                        if (isBugReveal) {
                          rowBg = currentRecord?.solved
                            ? 'bg-emerald-500/15'
                            : 'bg-amber-500/15';
                          numColor = currentRecord?.solved ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold';
                          marker = currentRecord?.solved ? '✓' : '!';
                        } else if (isSelected) {
                          rowBg = 'bg-amber-500/15 ring-1 ring-inset ring-amber-500/40';
                          numColor = 'text-amber-400 font-bold';
                          marker = '▸';
                        } else if (isWrong) {
                          rowBg = 'bg-rose-500/[0.07]';
                          numColor = 'text-rose-400/80';
                          marker = '×';
                        }

                        return (
                          <tr
                            key={lineNum}
                            data-line={lineNum}
                            onClick={() => handleSelectLine(lineNum)}
                            className={`transition-colors ${
                              isFinished ? 'cursor-default' : 'cursor-pointer'
                            } ${rowBg}`}
                          >
                            <td
                              className={`select-none whitespace-nowrap text-right pl-3 pr-2.5 min-w-[3.5rem] align-middle tabular-nums ${numColor}`}
                            >
                              {marker ? (
                                <span className="inline-block w-3.5 mr-1 text-center">{marker}</span>
                              ) : null}
                              {lineNum}
                            </td>
                            <td
                              className={`pr-4 pl-2 text-[#e2e6f2] ${
                                wrapCode ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                              }`}
                            >
                              {isBugReveal && puzzle.bugType === 'removed-check' ? (
                                <div className="space-y-1 py-0.5">
                                  <div
                                    data-testid="removed-check-gap"
                                    className="rounded border border-dashed border-rose-400/70 bg-rose-500/12 px-2 py-0.5 text-[11px] font-mono text-rose-300"
                                  >
                                    ↳ Deleted check was right here
                                  </div>
                                  <div>{lineText || ' '}</div>
                                </div>
                              ) : (
                                lineText || ' '
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Plain-English Line Explainer (Beginner Mode, before finish) */}
                {isBeginner && !isFinished && (
                  <div className="border-t border-[#252936] bg-[#0f1116] px-4 py-4">
                    {selectedLine !== null ? (
                      <div className="space-y-3">
                        <div>
                          <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                            Line {selectedLine} in plain English
                          </span>
                          <p className="text-sm sm:text-base text-[#eef0f6] mt-1 leading-relaxed">
                            {tappedLineMeaning}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleGuess}
                          className="w-full min-h-[48px] bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-[#0c0d10] font-bold text-base rounded-xl px-4 py-3 transition-colors cursor-pointer"
                        >
                          This line looks broken!
                        </button>
                      </div>
                    ) : (
                      <p className="text-sm text-[#9aa2ba]">
                        Tap any line of code above to see what it does in plain English — no penalty for exploring!
                      </p>
                    )}
                  </div>
                )}

                {/* End-of-Round Breakdown */}
                {isFinished && (
                  <div className="view-enter border-t border-[#252936] bg-[#0f1116] px-4 py-5 space-y-4">
                    {currentRecord?.solved && (
                      <div className="celebrate-pop inline-flex items-center gap-2 rounded-full bg-emerald-500/15 border border-emerald-500/40 px-3.5 py-1 text-xs font-bold text-emerald-300">
                        <span aria-hidden="true">🎉</span> Bug spotted on line {puzzle.bugLine}!
                      </div>
                    )}

                    {isBeginner ? (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-3.5">
                            <div className="text-xs font-bold text-rose-400 mb-1">What broke</div>
                            <p className="text-sm text-[#eef0f6] leading-relaxed">{puzzle.whatBroke}</p>
                          </div>
                          <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-3.5">
                            <div className="text-xs font-bold text-amber-400 mb-1">Why it matters</div>
                            <p className="text-sm text-[#eef0f6] leading-relaxed">{puzzle.whyItMatters}</p>
                          </div>
                          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3.5">
                            <div className="text-xs font-bold text-emerald-400 mb-1">How to fix it</div>
                            <p className="text-sm text-[#eef0f6] leading-relaxed">{puzzle.howToFix}</p>
                          </div>
                        </div>

                        <div className="rounded-xl border border-[#252936] bg-[#0a0b0e] p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                              Prompt to ask your AI coding tool
                            </span>
                            <button
                              type="button"
                              onClick={handleCopyAiPrompt}
                              className="min-h-[38px] px-3.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 text-xs font-bold cursor-pointer"
                            >
                              {copiedPrompt ? '✓ Copied prompt!' : 'Copy AI prompt'}
                            </button>
                          </div>
                          <p className="text-sm text-[#d9deec] leading-relaxed select-all">
                            {puzzle.aiPrompt}
                          </p>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs uppercase tracking-wider text-amber-400 font-semibold">
                            Diff Reveal · {puzzle.bugLabel}
                          </span>
                          <span className="font-mono text-xs text-[#8b92a8]">
                            line {puzzle.bugLine}
                          </span>
                        </div>
                        <div className="rounded-lg border border-[#252936] bg-[#0a0b0e] font-mono text-xs overflow-x-auto">
                          {puzzle.removedLines && puzzle.removedLines.length > 0 ? (
                            <>
                              <div className="px-3 py-1 bg-[#13151b] text-[#8b92a8] text-[10px] uppercase tracking-wider border-b border-[#252936]">
                                Deleted check (removed in broken copy)
                              </div>
                              {puzzle.removedLines.map((ln, idx) => (
                                <div
                                  key={idx}
                                  className="px-3 py-1.5 bg-rose-500/12 text-rose-300 whitespace-pre"
                                >
                                  - {ln}
                                </div>
                              ))}
                            </>
                          ) : (
                            <>
                              <div className="px-3 py-1.5 bg-rose-500/12 text-rose-300 whitespace-pre">
                                - {puzzle.brokenLine}
                              </div>
                              <div className="px-3 py-1.5 bg-emerald-500/12 text-emerald-300 whitespace-pre">
                                + {puzzle.fixedLine}
                              </div>
                            </>
                          )}
                        </div>
                        <p className="text-sm text-[#c7cddf] leading-relaxed">
                          {renderInlineCode(puzzle.explanation)}
                        </p>
                      </>
                    )}
                  </div>
                )}
              </section>

              {/* Right Control Panel */}
              <aside className="space-y-4">
                <div className="rounded-2xl border border-[#252936] bg-[#13151b] p-4 sm:p-5 space-y-4">
                  {isBeginner ? (
                    <>
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                          {usingCustom
                            ? 'Your own code'
                            : `Puzzle ${activeIndex + 1} of ${PUZZLES.length}`}
                        </p>
                        <h3 className="text-lg font-bold text-[#eef0f6] mt-0.5">
                          {puzzle.beginnerTitle}
                        </h3>
                        <p className="text-sm text-[#9aa2ba] mt-1">
                          Take your time. Tap lines to read them, ask for hints, or reveal the answer anytime.
                        </p>
                      </div>

                      {!isFinished ? (
                        <div className="space-y-3 pt-2 border-t border-[#252936]">
                          <button
                            type="button"
                            onClick={handleGuess}
                            disabled={selectedLine === null}
                            className="w-full min-h-[50px] bg-amber-500 hover:bg-amber-400 disabled:opacity-45 disabled:cursor-not-allowed text-[#0c0d10] font-bold text-base rounded-xl px-4 py-3 transition-colors cursor-pointer"
                          >
                            {selectedLine !== null
                              ? `Pick line ${selectedLine} as the bug`
                              : 'Tap a line first'}
                          </button>

                          <button
                            type="button"
                            onClick={handleHint}
                            disabled={hintsUsed >= activeHints.length}
                            className="w-full min-h-[48px] bg-[#191c24] hover:bg-[#222633] disabled:opacity-40 disabled:cursor-not-allowed text-[#eef0f6] border border-[#252936] font-semibold text-sm rounded-xl px-4 py-3 transition-colors cursor-pointer"
                          >
                            {hintsUsed >= activeHints.length
                              ? 'All hints shown'
                              : `Need a hint? (${hintsUsed}/${activeHints.length})`}
                          </button>

                          <button
                            type="button"
                            onClick={handleGiveUp}
                            className="w-full min-h-[46px] bg-transparent hover:bg-rose-500/10 text-[#a6adc4] hover:text-rose-300 border border-[#252936] hover:border-rose-500/30 font-semibold text-sm rounded-xl px-4 py-2.5 transition-colors cursor-pointer"
                          >
                            Show me the answer
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-3 pt-2 border-t border-[#252936]">
                          <button
                            type="button"
                            onClick={() =>
                              usingCustom
                                ? setView('upload')
                                : switchPuzzle((activeIndex + 1) % PUZZLES.length)
                            }
                            className="w-full min-h-[50px] bg-emerald-500 hover:bg-emerald-400 text-[#0c0d10] font-bold text-base rounded-xl px-4 py-3 cursor-pointer"
                          >
                            {usingCustom ? 'Plant another bug →' : 'Next puzzle →'}
                          </button>
                          <button
                            type="button"
                            onClick={handleRetryPuzzle}
                            className="w-full min-h-[46px] bg-[#191c24] hover:bg-[#222633] text-[#eef0f6] border border-[#252936] font-semibold text-sm rounded-xl px-4 py-2.5 cursor-pointer"
                          >
                            Try this puzzle again
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
                            {usingCustom ? 'Custom Upload' : `Incident #${activeIndex + 1}`}
                          </span>
                          <span className="font-mono text-[11px] text-[#8b92a8]">
                            {puzzle.difficulty}
                          </span>
                        </div>
                        <h3 className="text-lg font-bold text-[#eef0f6]">{puzzle.title}</h3>
                        <p className="text-sm text-[#8b92a8] mt-1 leading-relaxed">
                          {puzzle.summary}
                        </p>
                      </div>

                      {!isFinished ? (
                        <div className="space-y-3 pt-2 border-t border-[#252936]">
                          <div className="flex items-center gap-2">
                            <label htmlFor="line-input" className="sr-only">
                              Line number
                            </label>
                            <input
                              id="line-input"
                              type="number"
                              min={1}
                              max={lines.length}
                              value={manualLine}
                              onChange={(e) => {
                                setManualLine(e.target.value);
                                const n = Number.parseInt(e.target.value, 10);
                                setSelectedLine(Number.isFinite(n) ? n : null);
                              }}
                              placeholder="Line #"
                              className="w-24 font-mono text-sm bg-[#0c0d10] border border-[#252936] focus:border-amber-500/70 focus:outline-none rounded-lg px-3 py-2.5 text-[#eef0f6] tabular-nums min-h-[44px]"
                            />
                            <button
                              type="button"
                              onClick={handleGuess}
                              className="flex-1 min-h-[44px] bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-[#0c0d10] font-semibold text-sm rounded-lg px-4 py-2 transition-colors cursor-pointer"
                            >
                              {selectedLine ? `Accuse line ${selectedLine}` : 'Submit line'}
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={handleHint}
                              disabled={hintsUsed >= activeHints.length}
                              className="min-h-[44px] font-mono text-xs bg-[#191c24] hover:bg-[#222633] disabled:opacity-40 disabled:cursor-not-allowed text-[#eef0f6] border border-[#252936] rounded-lg px-3 py-2 transition-colors cursor-pointer"
                            >
                              Hint ({hintsUsed}/{activeHints.length})
                            </button>
                            <button
                              type="button"
                              onClick={handleGiveUp}
                              className="min-h-[44px] font-mono text-xs bg-[#191c24] hover:bg-rose-500/15 hover:text-rose-300 hover:border-rose-500/30 text-[#8b92a8] border border-[#252936] rounded-lg px-3 py-2 transition-colors cursor-pointer"
                            >
                              Show me the answer
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-3 pt-2 border-t border-[#252936]">
                          <div className="grid grid-cols-3 gap-2 text-center font-mono">
                            <div className="rounded-lg bg-[#0c0d10] border border-[#252936] p-2">
                              <div className="text-[10px] text-[#8b92a8] uppercase">Score</div>
                              <div className="text-lg font-bold text-amber-400">
                                {currentRecord?.score}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#0c0d10] border border-[#252936] p-2">
                              <div className="text-[10px] text-[#8b92a8] uppercase">Time</div>
                              <div className="text-lg font-bold text-[#eef0f6]">
                                {formatTime(displayTime)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#0c0d10] border border-[#252936] p-2">
                              <div className="text-[10px] text-[#8b92a8] uppercase">Hints</div>
                              <div className="text-lg font-bold text-[#eef0f6]">
                                {currentRecord?.hintsUsed}/{activeHints.length}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={handleCopyShare}
                            className="w-full min-h-[46px] bg-emerald-500 hover:bg-emerald-400 text-[#0c0d10] font-semibold text-sm rounded-lg px-4 py-2.5 transition-colors cursor-pointer"
                          >
                            {copiedShare ? '✓ Copied shareable score!' : 'Copy shareable score'}
                          </button>

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={handleRetryPuzzle}
                              className="min-h-[44px] font-mono text-xs bg-[#191c24] hover:bg-[#222633] text-[#eef0f6] border border-[#252936] rounded-lg px-3 py-2 cursor-pointer"
                            >
                              Retry
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                usingCustom
                                  ? setView('upload')
                                  : switchPuzzle((activeIndex + 1) % PUZZLES.length)
                              }
                              className="min-h-[44px] font-mono text-xs bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 rounded-lg px-3 py-2 cursor-pointer"
                            >
                              {usingCustom ? 'Upload another →' : 'Next puzzle →'}
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Feedback Message (shakes on wrong guess!) */}
                  {statusMessage && (
                    <div
                      key={statusMessage.tone === 'error' ? `err-${shakeTick}` : statusMessage.tone}
                      className={`rounded-xl px-3.5 py-3 text-sm border ${
                        statusMessage.tone === 'success'
                          ? 'celebrate-pop bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : statusMessage.tone === 'error'
                            ? 'shake-once bg-rose-500/10 border-rose-500/30 text-rose-300'
                            : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      }`}
                    >
                      {statusMessage.text}
                    </div>
                  )}
                </div>

                {/* Hints Card */}
                <div className="rounded-2xl border border-[#252936] bg-[#13151b] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#9aa2ba]">
                      {isBeginner ? 'Hints (gentle → direct)' : 'Hints (−150 pts each)'}
                    </h4>
                    <span className="text-xs font-semibold text-amber-400">
                      {hintsUsed}/{activeHints.length}
                    </span>
                  </div>
                  {hintsUsed === 0 ? (
                    <p className="text-sm text-[#7f87a0]">
                      {isBeginner
                        ? 'Need a gentle nudge? Tap "Need a hint?" above anytime.'
                        : 'No hints revealed yet. Stuck? Click Hint for a nudge.'}
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {activeHints.slice(0, hintsUsed).map((hint, i) => (
                        <li
                          key={i}
                          className="view-enter text-sm leading-relaxed text-[#e2e6f2] bg-[#0c0d10] border border-[#252936] rounded-xl px-3.5 py-2.5"
                        >
                          <span className="font-bold text-amber-400 mr-1.5">#{i + 1}</span>
                          {isBeginner ? hint : renderInlineCode(hint)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Expert-only Scoring Rules */}
                {!isBeginner && (
                  <div className="rounded-xl border border-[#252936] bg-[#13151b]/70 p-4 text-[11px] font-mono text-[#8b92a8] space-y-1">
                    <div className="text-[#eef0f6] uppercase tracking-wider mb-1">Scoring</div>
                    <div>Start: 1000 pts · Time: −2 pts/sec (max −500)</div>
                    <div>Hint: −150 pts · Wrong guess: −50 pts</div>
                    <div>Minimum solve score: 50 pts</div>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[#252936] mt-10 py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#8b92a8]">
          <span>Break My Repo · Your code is parsed locally and never uploaded or executed.</span>
          <a
            href="https://github.com/zoro-uchiha-007/break-my-repo"
            target="_blank"
            rel="noreferrer"
            className="text-amber-400 hover:text-amber-300"
          >
            MIT License · zoro-uchiha-007/break-my-repo
          </a>
        </div>
      </footer>
    </div>
  );
}
