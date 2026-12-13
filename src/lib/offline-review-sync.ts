import { Effect, Schema } from "effect";

import { run } from "@/effect/runtime";
import { authStore } from "@/effect/services/Auth";
import { Tauri } from "@/effect/Tauri";

export interface OfflineReviewTarget {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly head: string | null;
  readonly base: string | null;
  readonly updatedAt: string;
}

const Outcome = Schema.Literals(["current", "saved", "unavailable", "retry", "paused"]);
type Outcome = typeof Outcome.Type;

const keyOf = ({ owner, repo, number }: OfflineReviewTarget) =>
  `${owner.toLowerCase()}/${repo.toLowerCase()}#${number}`;

function covers(previous: OfflineReviewTarget | undefined, target: OfflineReviewTarget) {
  return !!previous && (Date.parse(previous.updatedAt) > Date.parse(target.updatedAt) ||
    (previous.updatedAt === target.updatedAt &&
      (target.head == null || previous.head === target.head) &&
      (target.base == null || previous.base === target.base)));
}

/** Run one background download at a time, with detected updates ahead of the initial backfill. */
export function createOfflineReviewQueue(
  connectedScope: () => string | null,
  download: (review: OfflineReviewTarget) => Promise<Outcome>,
) {
  let scope: string | null = null;
  let running: Promise<void> | undefined;
  let active: OfflineReviewTarget | undefined;
  const pending = new Map<string, OfflineReviewTarget>();
  const urgent = new Set<string>();
  const completed = new Map<string, OfflineReviewTarget>();

  async function drain() {
    while (pending.size && connectedScope() === scope) {
      const currentScope = scope;
      const key = urgent.values().next().value ?? pending.keys().next().value!;
      const review = pending.get(key)!;
      pending.delete(key);
      urgent.delete(key);
      active = review;
      let outcome: Outcome;
      try {
        outcome = await download(review);
      } catch (error) {
        console.warn("[offline-review] cache sync failed", error);
        outcome = "paused";
      } finally {
        active = undefined;
      }
      if (currentScope !== scope) continue;
      if (outcome === "saved" || outcome === "current" || outcome === "unavailable") {
        completed.set(key, review);
      } else if (outcome === "paused") {
        // Resume after the next connected sync pass. A newer target already in
        // the queue should take precedence over the interrupted download.
        if (!pending.has(key)) {
          pending.set(key, review);
          urgent.add(key);
        }
        return;
      }
    }
  }

  return {
    enqueue(targets: readonly OfflineReviewTarget[], prioritize = false): Promise<void> {
      const nextScope = connectedScope();
      if (!nextScope) return Promise.resolve();
      if (scope !== nextScope) {
        scope = nextScope;
        active = undefined;
        pending.clear();
        urgent.clear();
        completed.clear();
      }
      for (const target of targets) {
        const key = keyOf(target);
        if (covers(completed.get(key), target) ||
            (active && keyOf(active) === key && covers(active, target))) continue;
        if (!covers(pending.get(key), target)) pending.set(key, target);
        if (prioritize) urgent.add(key);
      }
      running ??= drain().finally(() => { running = undefined; });
      return running;
    },
  };
}

function connectedAccount(): string | null {
  const auth = authStore.get();
  return auth.signedIn && !auth.offline && auth.viewer && globalThis.navigator?.onLine !== false
    ? `${auth.host.toLowerCase()}/${auth.viewer.login.toLowerCase()}`
    : null;
}

let blocked: { account: string; until: number } | undefined;
const offlineReviews = createOfflineReviewQueue(connectedAccount, async (review) => {
  const account = connectedAccount();
  if (!account || (blocked?.account === account && blocked.until > Date.now())) return "paused";
  const host = authStore.get().host;
  const outcome = await run(Effect.flatMap(Tauri, (tauri) =>
    tauri.invoke("gh_refresh_review_cache", { host, review }, Outcome),
  ));
  if (outcome === "paused") blocked = { account, until: Date.now() + 60_000 };
  // Local cache hits stay cheap. Pace actual downloads during a large backfill.
  if (outcome === "saved") await new Promise((resolve) => setTimeout(resolve, 250));
  return outcome;
});

export function syncOfflineReviews(targets: readonly OfflineReviewTarget[], prioritize = false): void {
  void offlineReviews.enqueue(targets, prioritize);
}
