import { expect, test } from "bun:test";
import { observeChunk, checkChunks } from "../src/features/pr/viewport-recovery";

test("late mounting and scroll recover chunks without intersection callbacks", () => {
  const box = (top: number, bottom: number) => ({ top, bottom });
  let bounds = box(100, 800);
  let rows = box(100, 1800);
  const root = { getBoundingClientRect: () => bounds } as Element;
  const chunk = { getBoundingClientRect: () => rows } as Element;
  const visible: boolean[] = [];
  const stop = observeChunk(root, chunk, (value) => visible.push(value));
  expect(visible).toEqual([true]);
  rows = box(-3000, -1800);
  checkChunks(root);
  checkChunks(root);
  expect(visible).toEqual([true, false]);
  rows = box(-100, 600);
  checkChunks(root);
  expect(visible).toEqual([true, false, true]);
  bounds = box(0, 0);
  rows = box(3000, 5000);
  checkChunks(root);
  stop();
  bounds = box(100, 800);
  checkChunks(root);
  expect(visible).toEqual([true, false, true]);
});

test("missed scroll events recover the file range without moving the reader", async () => {
  const { reconcileOffset } = await import("../src/features/pr/viewport-recovery");
  const root = { clientHeight: 700, scrollTop: 8300 };
  const updates: number[] = [];
  const update = (offset: number) => updates.push(offset);
  reconcileOffset(root, 10, update);
  reconcileOffset(root, 8300, update);
  reconcileOffset({ ...root, clientHeight: 0 }, 10, update);
  expect(updates).toEqual([8300]);
  expect(root.scrollTop).toBe(8300);
});
