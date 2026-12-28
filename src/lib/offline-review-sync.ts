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
  download: (reviews: OfflineReviewTarget[]) => Promise<readonly Outcome[]>,
) {
  let scope: string | null = null;
  let running: Promise<void> | undefined;
  const pending = new Map<string, OfflineReviewTarget>();
  const urgent = new Set<string>();
  const completed = new Map<string, OfflineReviewTarget>();

  async function drain() {
    while (pending.size && connectedScope() === scope) {
      const currentScope = scope;
      // Leave entries pending until Rust confirms the processed prefix. A new
      // revision can replace one while its old snapshot is being checked.
      const keys: string[] = [];
      for (const key of urgent) {
        keys.push(key);
        if (keys.length === 128) break;
      }
      for (const key of pending.keys()) {
        if (keys.length === 128) break;
        if (!urgent.has(key)) keys.push(key);
      }
      const batch = keys.map((key) => pending.get(key)!);
      let outcomes: readonly Outcome[];
      try {
        outcomes = await download(batch);
      } catch (error) {
        console.warn("[offline-review] cache sync failed", error);
        outcomes = ["paused"];
      }
      if (currentScope !== scope) continue;
      if (!outcomes.length || outcomes.length > batch.length) return;
      for (const [index, outcome] of outcomes.entries()) {
        const key = keys[index];
        const review = batch[index];
        if (outcome === "paused") {
          urgent.add(key);
          return;
        }
        if (pending.get(key) !== review) continue;
        pending.delete(key);
        urgent.delete(key);
        if (outcome !== "retry") completed.set(key, review);
      }
    }
  }

  return {
    enqueue(targets: readonly OfflineReviewTarget[], prioritize = false): Promise<void> {
      const nextScope = connectedScope();
      if (!nextScope) return Promise.resolve();
      if (scope !== nextScope) {
        scope = nextScope;
        pending.clear();
        urgent.clear();
        completed.clear();
      }
      for (const target of targets) {
        const key = keyOf(target);
        if (covers(completed.get(key), target)) continue;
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
const offlineReviews = createOfflineReviewQueue(connectedAccount, async (reviews) => {
  const account = connectedAccount();
  if (!account || (blocked?.account === account && blocked.until > Date.now())) return ["paused"];
  const host = authStore.get().host;
  const outcomes = await run(Effect.flatMap(Tauri, (tauri) =>
    tauri.invoke("gh_refresh_review_cache", { host, reviews }, Schema.Array(Outcome)),
  ));
  if (outcomes.includes("paused")) blocked = { account, until: Date.now() + 60_000 };
  return outcomes;
});

export function syncOfflineReviews(targets: readonly OfflineReviewTarget[], prioritize = false): void {
  void offlineReviews.enqueue(targets, prioritize);
}
