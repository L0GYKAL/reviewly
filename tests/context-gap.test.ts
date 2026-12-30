import { expect, test } from "bun:test";
import { CONTEXT_BATCH_SIZE, contextWindow } from "../src/features/pr/context-gap";

test("expanding from opposite ends leaves only the middle hidden", () => {
  const size = CONTEXT_BATCH_SIZE;
  expect(size).toBe(20);
  expect(contextWindow(47, { down: size, up: size })).toEqual({
    down: 20,
    up: 20,
    upStart: 27,
    remaining: 7,
    count: 40,
  });
});

test("repeated clicks never overlap or skip lines at a gap boundary", () => {
  for (const total of [1, 19, 20, 21, 40, 47, 150]) {
    for (const side of ["up", "down"] as const) {
      const requested = { up: 0, down: 0 };
      for (let i = 0; i < 10; i++) {
        requested[i % 2 ? side : side === "up" ? "down" : "up"] += CONTEXT_BATCH_SIZE;
        const gap = contextWindow(total, requested);
        expect(gap.down).toBeLessThanOrEqual(gap.upStart);
        expect(gap.count).toBe(Math.min(total, (i + 1) * 20));
        expect(gap.remaining).toBe(gap.upStart - gap.down);
      }
    }
  }
});

test("unknown trailing length waits for the file and clamps the last batch", () => {
  expect(contextWindow(null).remaining).toBeNull();
  expect(contextWindow(3, { down: 20, up: 0 }).count).toBe(3);
  expect(contextWindow(0).count).toBe(0);
});
