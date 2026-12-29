import { describe, expect, test } from "bun:test";

import type { PullFile } from "../src/effect/schema";
import {
  estimateFileHeight,
  fileReadingPercent,
  findDiffHits,
  findLinePins,
  searchPins,
  hunkStarts,
  LARGE_DIFF_LINES,
  lineFraction,
  shouldFoldLargeDiff,
} from "../src/features/pr/virtual-diff";

const file = (patch: string, filename = "src/example.ts") =>
  ({
    filename,
    patch,
    status: "modified",
    additions: 2,
    deletions: 1,
    changes: 3,
  }) as PullFile;

describe("virtual diff model", () => {
  const changed = file("@@ -10,3 +10,4 @@\n same\n-old value\n+new value\n+find me\n tail");

  test("searches unmounted patches by path, side and line", () => {
    expect(findDiffHits(changed, "value")).toEqual([
      { path: "src/example.ts", side: "L", line: 11 },
      { path: "src/example.ts", side: "R", line: 11 },
    ]);
    expect(findDiffHits(changed, "find me")).toEqual([
      { path: "src/example.ts", side: "R", line: 12 },
    ]);
  });

  test("find combines folded lines and restores matching lines in patch order", () => {
    const next = file(changed.patch!, "other.ts");
    const matches = [...findLinePins(changed, "value"), ...findLinePins(next, "value")];
    const pins = searchPins(matches, (path) => path === next.filename);
    expect(pins[0]).toEqual({ path: changed.filename, fraction: 0, count: 2 });
    expect(pins.slice(1).map((pin) => pin.hit)).toEqual(findDiffHits(next, "value"));
    expect(pins[1].fraction).toBeLessThan(pins[2].fraction);
    expect(searchPins(matches, () => true)).toEqual(matches);
    expect(searchPins(matches, () => false).map((pin) => pin.count)).toEqual([2, 2]);
    expect(searchPins(findLinePins(next, "absent"), () => false)).toEqual([]);
  });

  test("provides stable estimated geometry for navigation and the minimap", () => {
    expect(hunkStarts(changed)).toEqual([{ path: "src/example.ts", side: "R", line: 10 }]);
    expect(lineFraction(changed, "R", 12)).toBeGreaterThan(0);
    expect(lineFraction(changed, "R", 12)).toBeLessThan(1);
    expect(estimateFileHeight(changed, false)).toBeGreaterThan(estimateFileHeight(changed, true));
  });

  test("accounts for wrapping when estimating an unmounted file's height", () => {
    const long = file(`@@ -1 +1 @@\n-${"a".repeat(32)}\n+${"b".repeat(32)}`);
    expect(estimateFileHeight(long, false, 16)).toBe(estimateFileHeight(long, false) + 40);
    expect(estimateFileHeight(long, true, 16)).toBe(estimateFileHeight(long, true));
  });

  test("folds a pathological single-file diff before it can monopolize the UI thread", () => {
    const huge = file(
      `@@ -1,1 +1,${LARGE_DIFF_LINES + 1} @@\n${Array.from(
        { length: LARGE_DIFF_LINES + 1 },
        (_, index) => `+line ${index}`,
      ).join("\n")}`,
    );
    expect(shouldFoldLargeDiff(huge)).toBe(true);
    expect(shouldFoldLargeDiff(changed)).toBe(false);
  });

  test("defaults to collapsed above 200 changed lines", () => {
    expect(shouldFoldLargeDiff({ ...changed, changes: 200 })).toBe(false);
    expect(shouldFoldLargeDiff({ ...changed, changes: 201 })).toBe(true);
  });
});

describe("file reading position", () => {
  test("tracks the current viewport in either direction and finishes only at the bottom", () => {
    expect([100, 0, -300, -599, -600, -150].map((top) =>
      fileReadingPercent(top, top + 1000, 400))).toEqual([0, 0, 50, 99, 100, 25]);
  });

  test("uses only displayed height when context expands or wraps", () => {
    expect(fileReadingPercent(-200, 600, 400)).toBe(50);
    expect(fileReadingPercent(-200, 1000, 400)).toBe(25);
    expect(fileReadingPercent(-250, 750, 500)).toBe(50);
  });

  test("short files fill as they enter the pane", () => {
    expect(fileReadingPercent(400, 600, 400)).toBe(0);
    expect(fileReadingPercent(300, 500, 400)).toBe(50);
    expect(fileReadingPercent(200, 400, 400)).toBe(100);
  });
});
