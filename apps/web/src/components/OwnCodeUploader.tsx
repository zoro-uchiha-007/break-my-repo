'use client';

import { useRef, useState } from 'react';
import {
  CodeScanError,
  readFilesFromDataTransfer,
  readFilesFromGitHub,
  readFilesFromList,
} from '@/lib/codeScanner';
import { plantBugInBrowser } from '@/lib/browserMutator';
import type { Puzzle } from '@/data/puzzles';

interface OwnCodeUploaderProps {
  onPuzzleReady: (puzzle: Puzzle) => void;
  onStartPlanting: () => void;
  onCancel: () => void;
  isBeginner: boolean;
}

export default function OwnCodeUploader({
  onPuzzleReady,
  onStartPlanting,
  onCancel,
  isBeginner,
}: OwnCodeUploaderProps) {
  const [dragging, setDragging] = useState(false);
  const [githubUrl, setGithubUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const processScan = async (runScan: () => Promise<import('@/lib/codeScanner').ScanResult>) => {
    setError(null);
    setLoading(true);
    try {
      const scan = await runScan();
      const puzzle = plantBugInBrowser(scan);
      onStartPlanting();
      // Short visual "planting the bug" beat (respects reduced motion via CSS)
      window.setTimeout(() => {
        onPuzzleReady(puzzle);
      }, 950);
    } catch (err) {
      if (err instanceof CodeScanError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Something went wrong while reading those files.');
      }
      setLoading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    if (loading) return;
    void processScan(() => readFilesFromDataTransfer(e.dataTransfer));
  };

  const handleGitHubSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!githubUrl.trim()) {
      setError('Paste a public GitHub repository URL first.');
      return;
    }
    void processScan(() => readFilesFromGitHub(githubUrl));
  };

  return (
    <section
      aria-label="Play with your own code"
      className="view-enter rounded-2xl border border-[#252936] bg-[#13151b] p-5 sm:p-6 space-y-5 shadow-2xl shadow-black/40"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">
            Browser only · No backend · Nothing uploaded
          </p>
          <h2 className="text-xl sm:text-2xl font-bold text-[#eef0f6]">
            {isBeginner ? 'Try it on your own code' : 'Load your own JS/TS repo'}
          </h2>
          <p className="text-sm text-[#9aa2ba]">
            Drop a folder or ZIP, pick files, or paste a public GitHub link. Parsed right inside your browser — we never upload, run, or render your code as HTML.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[40px] px-3.5 rounded-xl border border-[#252936] hover:border-[#373d52] text-sm font-semibold text-[#a6adc4] hover:text-[#eef0f6] cursor-pointer"
        >
          Back to puzzles
        </button>
      </div>

      {/* Drag & Drop Zone */}
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={handleDrop}
        className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-all ${
          dragging ? 'dropzone-glow border-cyan-400 bg-cyan-500/10' : 'border-[#33394d] bg-[#0c0d10]'
        }`}
      >
        <div className="text-3xl mb-2" aria-hidden="true">
          {loading ? '🛠️' : '📂'}
        </div>
        <p className="text-base font-bold text-[#eef0f6]">
          {loading ? 'Reading files & planting a bug...' : 'Drop a JS/TS folder or .zip file here'}
        </p>
        <p className="text-xs text-[#8b92a8] mt-1.5">
          Limits: 10 MB ZIP · 25 MB unpacked · 300 files · 200 KB per file
        </p>
        <p className="text-xs text-[#6f768c] mt-1">
          Automatically skips <code className="font-mono">.env</code>, <code className="font-mono">node_modules</code>, build output, and test files.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 mt-5">
          <button
            type="button"
            disabled={loading}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[46px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#0c0d10] font-bold text-sm cursor-pointer transition-colors"
          >
            Choose files or ZIP
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => folderInputRef.current?.click()}
            className="min-h-[46px] px-5 rounded-xl bg-[#191c24] hover:bg-[#222633] disabled:opacity-50 text-[#eef0f6] border border-[#252936] font-semibold text-sm cursor-pointer transition-colors"
          >
            Choose folder
          </button>
        </div>

        {/* Hidden file inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".zip,.js,.jsx,.ts,.tsx,.mjs,.cjs"
          data-testid="file-picker"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void processScan(() => readFilesFromList(e.target.files!));
              e.target.value = '';
            }
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          data-testid="folder-picker"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void processScan(() => readFilesFromList(e.target.files!));
              e.target.value = '';
            }
          }}
        />
      </div>

      {/* Public GitHub Repo Input */}
      <form onSubmit={handleGitHubSubmit} className="space-y-2.5">
        <label htmlFor="github-repo-url" className="block text-sm font-semibold text-[#eef0f6]">
          Or paste a public GitHub repo link
        </label>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            id="github-repo-url"
            type="url"
            value={githubUrl}
            onChange={(e) => setGithubUrl(e.target.value)}
            placeholder="https://github.com/owner/repo"
            className="flex-1 min-h-[46px] rounded-xl bg-[#0c0d10] border border-[#252936] focus:border-cyan-400/70 focus:outline-none px-4 text-sm text-[#eef0f6] placeholder:text-[#5c637a]"
          />
          <button
            type="submit"
            disabled={loading}
            className="min-h-[46px] px-5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-50 border border-cyan-500/40 text-cyan-300 font-bold text-sm cursor-pointer transition-colors shrink-0"
          >
            Load GitHub repo
          </button>
        </div>
        <p className="text-xs text-[#7f87a0]">
          Read-only fetch from GitHub in your browser. Private repos are not supported.
        </p>
      </form>

      {/* Error Message */}
      {error && (
        <div
          role="alert"
          data-testid="upload-error"
          className="shake-once rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          {error}
        </div>
      )}
    </section>
  );
}
