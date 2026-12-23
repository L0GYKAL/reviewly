import type { Query, QueryClient } from "@tanstack/react-query";

// Count source text without serializing whole diffs. Shared snapshots may be
// counted twice. This is a conservative budget for disposable query data.
function sourceUnits({ queryKey: key, state: { data } }: Query): number {
  if (key[0] === "file-content") return typeof data === "string" ? data.length : 0;
  let files: unknown;
  if (key[0] === "pull" && key[4] === "files") files = data;
  else if (key[0] === "commit-review") files = (data as { commit?: { files?: unknown } })?.commit?.files;
  else if (key[0] === "offline-review" || key[0] === "branch-review" ||
    (key[0] === "pull" && key[4] === "snapshot")) {
    files = (data as { files?: unknown })?.files;
  }
  if (!Array.isArray(files)) return 0;
  let units = 0;
  for (const file of files) units += file?.patch?.length ?? 0;
  return units;
}

/** Bound inactive diff text across all reviews. Never evict observed queries
 * (including disabled offline observers), in-flight work, or persisted data. */
export function limitReviewMemory(client: QueryClient, budget = 8 * 1024 * 1024) {
  const cache = client.getQueryCache();
  const inactive = new Map<Query, { units: number; since: number }>();
  let maxAge = Infinity;
  let total = 0;
  const stop = cache.subscribe(({ type, query }) => {
    if (type !== "updated" && type !== "observerAdded" && type !== "observerRemoved" && type !== "removed") return;
    if (inactive.has(query)) {
      total -= inactive.get(query)!.units;
      inactive.delete(query);
    }
    if (type === "removed" || query.getObserversCount() || query.state.fetchStatus !== "idle") return;
    const units = sourceUnits(query);
    if (!units) return;
    inactive.set(query, { units, since: Date.now() });
    total += units;
    trim();
  });
  function trim(limit = budget, age = maxAge, now = Date.now()) {
    budget = limit;
    maxAge = age;
    // QueryCache emits "removed" synchronously, updating the running total.
    for (const oldest of inactive.keys()) {
      if (total <= budget && now - inactive.get(oldest)!.since < maxAge) break;
      cache.remove(oldest);
      // A reopened PR must not pair freshly fetched files with a still-fresh
      // detail query from the previous head.
      const key = oldest.queryKey;
      if (key[0] === "pull" && key[4] === "files") {
        const detail = cache.find({ queryKey: [...key.slice(0, 4), "detail"], exact: true });
        if (detail && !detail.getObserversCount() && detail.state.fetchStatus === "idle") cache.remove(detail);
        else detail?.invalidate();
      }
    }
  }
  return Object.assign(stop, { trim });
}
