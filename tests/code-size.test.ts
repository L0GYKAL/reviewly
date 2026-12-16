import { expect, test } from "bun:test";

import type { PullFile } from "../src/effect/schema";
import { decodePrefs } from "../src/effect/services/Prefs";
import { estimateFileHeight } from "../src/features/pr/virtual-diff";
import { CODE_SIZES, codeMetrics } from "../src/lib/code-size";

test("code size defaults safely and persists separately from UI zoom", () => {
  expect(decodePrefs({ zoom: 1.25 }).codeSize).toBe(12);
  expect(decodePrefs({ codeSize: 0, zoom: 1.25 })).toMatchObject({ codeSize: 12, zoom: 1.25 });
  expect(decodePrefs({ codeSize: 9, zoom: 1.5 })).toMatchObject({ codeSize: 9, zoom: 1.5 });
});

test("UI zoom leaves displayed code size and line spacing unchanged", () => {
  for (const size of CODE_SIZES) {
    for (const zoom of [0.8, 0.9, 1, 1.1, 1.25, 1.5]) {
      const metrics = codeMetrics(size, zoom);
      expect(metrics.fontSize * zoom).toBeCloseTo(size);
      expect(metrics.lineHeight * zoom).toBeCloseTo(codeMetrics(size, 1).lineHeight);
    }
  }
});

test("file estimates scale code rows while folded files keep their height", () => {
  const file = { patch: "+one\n+two\n+three" } as PullFile;
  const compact = codeMetrics(10, 1).lineHeight;
  expect(estimateFileHeight(file, false) - estimateFileHeight(file, false, undefined, compact)).toBe(12);
  expect(estimateFileHeight(file, true, undefined, compact)).toBe(estimateFileHeight(file, true));
});
