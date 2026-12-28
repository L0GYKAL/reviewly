import { poll, useReviewMode } from "@/lib/review-activity";
import { offlineDiscussion } from "@/lib/offline-discussion";
import { useOnline } from "@/app/online";
import { syncOfflineReviews } from "@/lib/offline-review-sync";
import { useAuth } from "@/effect/services/Auth";
import { run } from "@/effect/runtime";
import type * as S from "@/effect/schema";
import { GitHub, type PrRef } from "@/effect/services/GitHub";
import { type QueryClient, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import { useCallback, useEffect, useMemo } from "react";

/** A review thread as the page shows it: the comments in order, resolved or not, and the node id to resolve it. */
export interface Thread {
  readonly key: string;
  readonly nodeId: string | null;
  readonly path: string;
  readonly line: number | null;
  readonly side: string | null;
  readonly resolved: boolean;
  readonly comments: ReadonlyArray<S.ReviewComment>;
}

export function buildThreads(
  comments: ReadonlyArray<S.ReviewComment>,
  gql: ReadonlyArray<S.ReviewThreadGraphQL>,
): Thread[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const rootOf = (c: S.ReviewComment): S.ReviewComment => {
    let cur = c;
    for (let i = 0; i < 50 && cur.in_reply_to_id != null; i++) {
      const parent = byId.get(cur.in_reply_to_id);
      if (!parent) break;
      cur = parent;
    }
    return cur;
  };
  const groups = new Map<number, S.ReviewComment[]>();
  for (const c of comments) {
    const root = rootOf(c);
    const g = groups.get(root.id) ?? [];
    g.push(c);
    groups.set(root.id, g);
  }
  const gqlByComment = new Map<number, S.ReviewThreadGraphQL>();
  for (const t of gql) for (const id of t.comment_ids) gqlByComment.set(id, t);
  return [...groups.entries()].map(([rootId, cs]) => {
    cs.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const root = cs[0];
    const t = gqlByComment.get(rootId) ?? null;
    return {
      key: `t${rootId}`,
      nodeId: t?.id ?? null,
      path: root.path,
      line: root.line ?? root.original_line,
      side: root.side,
      resolved: t?.is_resolved ?? false,
      comments: cs,
    };
  });
}

export const pullKey = (ref: PrRef, name: string) =>
  ["pull", ref.owner, ref.repo, ref.number, name] as const;

/** A review is a decision on an active change, never on its immutable final state. */
export const isReviewablePull = (pull: Pick<S.PullDetail, "state" | "merged"> | null | undefined) =>
  Boolean(pull && pull.state === "open" && pull.merged !== true);

/** Both query consumers share one consistent snapshot of the base and head. */
export function loadReviewDiff(client: QueryClient, ref: PrRef) {
  return client.fetchQuery({
    queryKey: pullKey(ref, "snapshot"),
    queryFn: () => run(Effect.flatMap(GitHub, (github) => github.reviewDiff(ref))),
    staleTime: 60_000,
    retry: false,
  });
}

/** The PR's detail and files into the cache ahead of time, under the keys the page reads. */
export function prefetchPull(qc: QueryClient, ref: PrRef) {
  return Promise.all([
    qc.prefetchQuery({
      queryKey: pullKey(ref, "detail"),
      queryFn: async () => (await loadReviewDiff(qc, ref)).pull,
      staleTime: 60_000,
    }),
    qc.prefetchQuery({
      queryKey: pullKey(ref, "files"),
      queryFn: async () => (await loadReviewDiff(qc, ref)).files,
      staleTime: 60_000,
    }),
  ]);
}

// Only the active review mounts these queries. Follow the conversation without reloading the diff.
const COMMENT_REFRESH_MS = 30_000;
const conversationOptions = {
  staleTime: COMMENT_REFRESH_MS,
  refetchOnWindowFocus: true,
};
const reviewUpdateInterval = 15_000;
const retainDiffOnFocus = { refetchOnWindowFocus: false, refetchOnReconnect: false };

/** Everything the PR page reads, as parallel queries. The page draws what has arrived. */
export function usePullRequest(ref: PrRef, enabled = true) {
  const mode = useReviewMode();
  const conversationRefresh = {
    ...conversationOptions,
    refetchInterval: ({ state }: { state: { status: string } }) =>
      poll(mode, state.status === "error" ? 120_000 : COMMENT_REFRESH_MS),
  };
  const key = (name: string) => pullKey(ref, name);
  const qc = useQueryClient();
  const auth = useAuth();
  const online = useOnline();
  const connected = enabled && online && !auth.offline;
  const cached = useQuery({
    queryKey: ["offline-review", auth.host, ref.owner, ref.repo, ref.number],
    queryFn: () => run(Effect.flatMap(GitHub, (github) => github.cachedReviewDiff(ref))),
    enabled,
    networkMode: "always",
    refetchOnMount: "always",
    retry: false,
  });
  const offline = !online || auth.offline;
  const refetchCache = cached.refetch;
  useEffect(() => {
    if (enabled && offline) void refetchCache({ cancelRefetch: false });
  }, [enabled, offline, refetchCache]);
  const gh =
    <A>(f: (g: typeof GitHub.Service) => Effect.Effect<A, unknown, GitHub>) =>
    () =>
      run(Effect.flatMap(GitHub, f));
  const [pull, files, reviewComments, reviewThreads, reviews, issueComments, commits] = useQueries({
    queries: [
      { queryKey: key("detail"), queryFn: async () => (await loadReviewDiff(qc, ref)).pull, staleTime: 60_000, enabled: connected, ...retainDiffOnFocus },
      { queryKey: key("files"), queryFn: async () => (await loadReviewDiff(qc, ref)).files, staleTime: 60_000, enabled: connected, ...retainDiffOnFocus },
      {
        queryKey: key("review-comments"),
        queryFn: gh((g) => g.reviewComments(ref)),
        ...conversationRefresh,
        enabled: connected,
      },
      {
        queryKey: key("review-threads"),
        queryFn: gh((g) => g.reviewThreads(ref)),
        ...conversationRefresh,
        enabled: connected,
      },
      { queryKey: key("reviews"), queryFn: gh((g) => g.reviews(ref)), ...conversationRefresh, enabled: connected },
      {
        queryKey: key("issue-comments"),
        queryFn: gh((g) => g.issueComments(ref)),
        ...conversationRefresh,
        enabled: connected,
      },
      { queryKey: key("commits"), queryFn: gh((g) => g.commits(ref)), staleTime: 120_000, enabled: connected },
    ],
  });
  const sha = pull.data?.head.sha;
  const latest = useQuery<{ head: string; base: string }>({
    queryKey: key("latest-revision"),
    queryFn: gh((g) => g.pull(ref).pipe(Effect.map((value) => {
      const head = value.head.sha;
      const base = value.base.sha;
      syncOfflineReviews([{ ...ref, head, base, updatedAt: value.updated_at }], true);
      return { head, base };
    }))),
    enabled: connected && !!pull.data && !!files.data,
    retry: false,
    staleTime: reviewUpdateInterval,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => poll(mode, state.status === "error" ? 60_000 : reviewUpdateInterval),
  });
  const updateAvailable = !!(latest.data && pull.data &&
    (latest.data.head !== pull.data.head.sha || latest.data.base !== pull.data.base.sha));
  const checks = useQuery<S.CheckRuns>({
    queryKey: key(`checks:${sha ?? ""}`),
    queryFn: gh((g) => g.checks(ref.owner, ref.repo, sha ?? "")),
    enabled: connected && !!sha,
    staleTime: 10_000,
    // Running CI is a live surface. Poll quickly while work is in flight, then
    // stop completely as soon as the head commit settles.
    refetchInterval: (q) => {
      if (q.state.error) return poll(mode, 30_000);
      return q.state.data?.check_runs.some((r) => r.status !== "completed") ? poll(mode, 3_000) : false;
    },
  });
  const saved = useMemo(() => offlineDiscussion(cached.data?.conversation), [cached.data?.conversation]);
  // Use the last successful response while offline or reconnecting. An empty
  // live array is authoritative, including when a comment was deleted.
  const comments = reviewComments.data ?? saved.comments;
  const metadata = reviewThreads.data ?? saved.threads;
  const threads = useMemo(() => buildThreads(comments ?? [], metadata ?? []), [comments, metadata]);
  const refresh = useCallback(
    () => qc.invalidateQueries({ queryKey: ["pull", ref.owner, ref.repo, ref.number] }),
    [qc, ref.owner, ref.repo, ref.number],
  );
  const savedDiff = enabled && cached.data &&
    (!(pull.data && files.data) || (offline && cached.data.pull.updated_at >= pull.data.updated_at))
    ? cached.data
    : null;
  const hasDiff = Boolean(savedDiff || (pull.data && files.data));
  return {
    pull: savedDiff ? { ...pull, data: savedDiff.pull } : pull,
    files: savedDiff ? { ...files, data: savedDiff.files } : files,
    reviews: { ...reviews, data: reviews.data ?? saved.reviews },
    issueComments: { ...issueComments, data: issueComments.data ?? saved.discussion },
    discussionIncomplete: offline && !cached.isFetching && (
      !comments || !metadata || !(reviews.data ?? saved.reviews) || !(issueComments.data ?? saved.discussion)
    ),
    commits,
    checks,
    threads,
    loading: !hasDiff && (cached.isLoading || pull.isLoading || files.isLoading),
    error: !hasDiff && !cached.isLoading ? pull.error ?? files.error : null,
    offline,
    offlineMissing: enabled && !connected && !cached.isPending && !hasDiff,
    updateAvailable,
    refresh,
  };
}
