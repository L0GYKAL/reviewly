import type * as S from "@/effect/schema";
import { type Hunk, parsePatch } from "@/lib/diff";

export interface DiffHit {
  readonly path: string;
  readonly side: "L" | "R";
  readonly line: number;
}

/** Distances in the rendered diff, excluding the file header and inter-file gap. */
export function fileReadingPercent(top: number, bottom: number, viewportHeight: number): number {
  const height = bottom - top;
  if (height <= 0 || viewportHeight <= 0 || top >= viewportHeight) return 0;
  if (bottom <= viewportHeight + 0.5) return 100;
  // A short diff can be read in full before its header sticks.
  const fraction = height <= viewportHeight
    ? (viewportHeight - top) / height
    : -top / (height - viewportHeight);
  return Math.max(0, Math.min(99, Math.round(fraction * 100)));
}

const ROW_HEIGHT = 20;
const FILE_CHROME = 42;
export const LARGE_DIFF_LINES = 2_500;
const parsed = new WeakMap<object, Hunk[]>();
const lineCounts = new WeakMap<object, number>();
const wrappedRows = new WeakMap<object, { columns: number; rows: number }>();

const hunksFor = (file: S.PullFile) => {
  const cached = parsed.get(file);
  if (cached) return cached;
  const hunks = parsePatch(file.patch);
  parsed.set(file, hunks);
  return hunks;
};

const patchLineCount = (file: S.PullFile) => {
  const cached = lineCounts.get(file);
  if (cached != null) return cached;
  if (!file.patch) return 0;
  let lines = 1;
  for (let i = 0; i < file.patch.length; i++) if (file.patch.charCodeAt(i) === 10) lines++;
  lineCounts.set(file, lines);
  return lines;
};

const COLLAPSE_ABOVE_CHANGED_LINES = 200;

export function shouldFoldLargeDiff(file: S.PullFile): boolean {
  return file.changes > COLLAPSE_ABOVE_CHANGED_LINES || patchLineCount(file) > LARGE_DIFF_LINES;
}

/** A cheap first measurement; TanStack Virtual replaces it with the real height once mounted. */
export function estimateFileHeight(file: S.PullFile, folded: boolean, columns?: number, lineHeight = ROW_HEIGHT): number {
  if (folded) return 78;
  let rows = patchLineCount(file) || 2;
  if (columns && file.patch) {
    const cached = wrappedRows.get(file);
    if (cached?.columns === columns) rows = cached.rows;
    else {
      rows = file.patch.split("\n").reduce((total, line) =>
        total + (line.startsWith("@@") ? 1 : Math.max(1, Math.ceil((line.length - 1) / columns))),
      0);
      wrappedRows.set(file, { columns, rows });
    }
  }
  return FILE_CHROME + Math.max(2, rows) * lineHeight;
}

/** Approximate a line inside an unmounted file closely enough to order minimap and keyboard targets. */
export function lineFraction(file: S.PullFile, side: "L" | "R", line: number): number {
  const hunks = hunksFor(file);
  let ordinal = 0;
  let total = 0;
  for (const hunk of hunks) {
    for (const diffLine of hunk.lines) {
      if (diffLine.kind === "hunk") continue;
      if ((side === "L" ? diffLine.oldLine : diffLine.newLine) === line) ordinal = total;
      total++;
    }
  }
  return total ? Math.min(1, Math.max(0, ordinal / total)) : 0;
}

/** Search the patch model, not the DOM: virtualized files remain findable. */
export function findDiffHits(file: S.PullFile, needle: string): DiffHit[] {
  return findLinePins(file, needle).map((pin) => pin.hit);
}

export function findLinePins(file: S.PullFile, needle: string) {
  let rows = 0;
  const hits: (SearchPin & { hit: DiffHit })[] = [];
  for (const hunk of hunksFor(file)) {
    for (const diffLine of hunk.lines) {
      if (diffLine.kind === "hunk") continue;
      rows++;
      if (!diffLine.text.toLowerCase().includes(needle)) continue;
      const side = diffLine.kind === "del" ? "L" : "R";
      const line = side === "L" ? diffLine.oldLine : diffLine.newLine;
      if (line != null) {
        const hit = { path: file.filename, side, line } as const;
        hits.push({ path: file.filename, hit, fraction: rows - 0.5, count: 1 });
      }
    }
  }
  for (const pin of hits) pin.fraction /= rows;
  return hits;
}

export function hunkStarts(file: S.PullFile): DiffHit[] {
  return hunksFor(file).map((hunk) => ({
    path: file.filename,
    side: "R",
    line: hunk.newStart,
  }));
}

export type SearchPin = { path: string; hit?: DiffHit; fraction: number; count: number };

export function searchPins(matches: readonly SearchPin[], open: (path: string) => boolean) {
  const pins: SearchPin[] = [];
  for (const match of matches) {
    if (open(match.path)) pins.push(match);
    else {
      const last = pins.at(-1);
      if (last?.path === match.path) last.count++;
      else pins.push({ path: match.path, fraction: 0, count: 1 });
    }
  }
  return pins;
}
