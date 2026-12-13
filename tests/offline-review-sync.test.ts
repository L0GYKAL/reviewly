import { expect, test } from "bun:test";

import { createOfflineReviewQueue, type OfflineReviewTarget } from "@/lib/offline-review-sync";

const target = (number: number, head = "head", updatedAt = "2026-12-14T12:00:00Z"): OfflineReviewTarget => ({
  owner: "acme", repo: "ledger", number, head, base: "base", updatedAt,
});

test("new revisions jump ahead of the backfill without downloading unchanged reviews again", async () => {
  const downloads: [number, string | null][] = [];
  const gate = Promise.withResolvers<void>();
  const queue = createOfflineReviewQueue(() => "session", async (review) => {
    downloads.push([review.number, review.head]);
    if (review.number === 1) await gate.promise;
    return "saved";
  });
  const first = queue.enqueue([target(1), target(2), target(3)]);
  void queue.enqueue([target(3, "new-head"), target(4)], true);
  gate.resolve();
  await first;
  await queue.enqueue([target(1), target(2), target(3, "new-head"), target(4)]);
  expect(downloads).toEqual([[1, "head"], [3, "new-head"], [4, "head"], [2, "head"]]);
});

test("a temporary outage pauses background downloads and retries the missing review on recovery", async () => {
  let scope: string | null = "session";
  let paused = true;
  const downloads: number[] = [];
  const queue = createOfflineReviewQueue(() => scope, async (review) => {
    downloads.push(review.number);
    return paused ? "paused" : "saved";
  });
  await queue.enqueue([target(1), target(2)]);
  scope = null;
  await queue.enqueue([target(1), target(2)]);
  expect(downloads).toEqual([1]);
  paused = false;
  scope = "session";
  await queue.enqueue([target(1), target(2)]);
  expect(downloads).toEqual([1, 1, 2]);
});

test("a moving pull is retried on the next mirror pass and base-only changes trigger a refresh", async () => {
  const downloads: string[] = [];
  let moveOnce = true;
  const queue = createOfflineReviewQueue(() => "session", async (review) => {
    downloads.push(`${review.number}:${review.base}`);
    if (review.number === 1 && moveOnce) {
      moveOnce = false;
      return "retry";
    }
    return "saved";
  });
  await queue.enqueue([target(1), target(2)]);
  await queue.enqueue([target(1), target(2)]);
  await queue.enqueue([{ ...target(2), base: "advanced-base" }], true);
  expect(downloads).toEqual(["1:base", "2:base", "1:base", "2:advanced-base"]);
});
