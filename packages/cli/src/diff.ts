export interface DiffLine {
  kind: 'context' | 'remove' | 'add' | 'header';
  text: string;
}

/**
 * Generates a compact unified diff between original and mutated source text.
 */
export function buildUnifiedDiff(
  filePath: string,
  original: string,
  mutated: string,
  contextLines = 3
): DiffLine[] {
  const origLines = original.split(/\r?\n/);
  const mutLines = mutated.split(/\r?\n/);

  let start = 0;
  while (
    start < origLines.length &&
    start < mutLines.length &&
    origLines[start] === mutLines[start]
  ) {
    start++;
  }

  let origEnd = origLines.length - 1;
  let mutEnd = mutLines.length - 1;
  while (
    origEnd >= start &&
    mutEnd >= start &&
    origLines[origEnd] === mutLines[mutEnd]
  ) {
    origEnd--;
    mutEnd--;
  }

  const ctxStart = Math.max(0, start - contextLines);
  const origCtxEnd = Math.min(origLines.length - 1, origEnd + contextLines);
  const mutCtxEnd = Math.min(mutLines.length - 1, mutEnd + contextLines);

  const origCount = origCtxEnd - ctxStart + 1;
  const mutCount = mutCtxEnd - ctxStart + 1;

  const lines: DiffLine[] = [
    { kind: 'header', text: `--- a/${filePath}` },
    { kind: 'header', text: `+++ b/${filePath}` },
    {
      kind: 'header',
      text: `@@ -${ctxStart + 1},${origCount} +${ctxStart + 1},${mutCount} @@`,
    },
  ];

  for (let i = ctxStart; i < start; i++) {
    lines.push({ kind: 'context', text: ` ${origLines[i]}` });
  }
  for (let i = start; i <= origEnd; i++) {
    lines.push({ kind: 'remove', text: `-${origLines[i]}` });
  }
  for (let i = start; i <= mutEnd; i++) {
    lines.push({ kind: 'add', text: `+${mutLines[i]}` });
  }
  for (let i = origEnd + 1; i <= origCtxEnd; i++) {
    lines.push({ kind: 'context', text: ` ${origLines[i]}` });
  }

  return lines;
}

export function formatUnifiedDiff(
  filePath: string,
  original: string,
  mutated: string,
  useColor = false,
  contextLines = 3
): string {
  const diffLines = buildUnifiedDiff(filePath, original, mutated, contextLines);
  return diffLines
    .map((line) => {
      if (!useColor) return line.text;
      switch (line.kind) {
        case 'header':
          return `\x1b[36m${line.text}\x1b[0m`;
        case 'remove':
          return `\x1b[31m${line.text}\x1b[0m`;
        case 'add':
          return `\x1b[32m${line.text}\x1b[0m`;
        default:
          return `\x1b[90m${line.text}\x1b[0m`;
      }
    })
    .join('\n');
}
