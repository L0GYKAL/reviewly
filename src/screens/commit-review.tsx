import { useNavigate, useParams } from "@tanstack/react-router";
import { Effect } from "effect";
import { useMemo } from "react";

import { useOnline } from "@/app/online";
import { useEffectQuery } from "@/effect/runtime";
import type { CommitReview, PullDetail } from "@/effect/schema";
import { useAuth } from "@/effect/services/Auth";
import { Git } from "@/effect/services/Git";
import { GitHub, type PrRef } from "@/effect/services/GitHub";
import { useLocalCloneLookup } from "@/features/pr/clone";
import { fromLocalId } from "@/lib/local-id";
import { isCommitSha } from "@/lib/review-tabs";
import { ReviewWorkspace } from "./pr";

export function LocalCommitReviewScreen() {
  const { id, sha } = useParams({ from: "/local/$id/commit/$sha" });
  const navigate = useNavigate();
  const path = fromLocalId(id);
  return <CommitReviewPage
    sha={sha}
    checkout={path}
    refInfo={{ owner: "local", repo: path.split(/[\\/]/).at(-1) || "repository", number: 0 }}
    back={() => navigate({ to: "/local/$id", params: { id }, search: {} })}
  />;
}

export function PullCommitReviewScreen() {
  const { owner, repo, number, sha } = useParams({ from: "/pr/$owner/$repo/$number/commit/$sha" });
  const navigate = useNavigate();
  const clone = useLocalCloneLookup(owner, repo);
  return <CommitReviewPage
    sha={sha}
    checkout={clone.path}
    waitingForClone={clone.loading}
    refInfo={{ owner, repo, number: Number(number) }}
    fromPull
    back={() => navigate({ to: "/pr/$owner/$repo/$number", params: { owner, repo, number }, search: {} })}
  />;
}

function CommitReviewPage({ sha, checkout, waitingForClone = false, refInfo, fromPull = false, back }: {
  sha: string;
  checkout: string | null;
  waitingForClone?: boolean;
  refInfo: PrRef;
  fromPull?: boolean;
  back: () => Promise<void>;
}) {
  const auth = useAuth();
  const online = useOnline();
  const offline = !online || auth.offline;
  const commitSha = sha.toLowerCase();
  const effect = Effect.gen(function* () {
    if (checkout) {
      const git = yield* Git;
      const local = yield* git.commitReview(checkout, commitSha).pipe(
        Effect.map((commit) => ({ commit, path: checkout })),
        Effect.catch((error) => fromPull ? Effect.succeed(null) : Effect.fail(error)),
      );
      if (local) return local;
    }
    const github = yield* GitHub;
    const commit = yield* github.commitReview(refInfo, commitSha, offline);
    return { commit, path: null };
  });
  const valid = isCommitSha(commitSha) && (!fromPull || (Number.isSafeInteger(refInfo.number) && refInfo.number > 0));
  const key = JSON.stringify(["commit-review", fromPull ? auth.host : checkout, refInfo.owner, refInfo.repo, refInfo.number, commitSha]);
  const query = useEffectQuery(["commit-review", key, checkout], effect, {
    enabled: valid && !waitingForClone && (!fromPull || !auth.loading),
    networkMode: "always",
    staleTime: Infinity,
    retry: false,
    refetchOnReconnect: true,
  });
  const data = query.data?.commit;
  const pull = useMemo(() => data && commitAsReview(data), [data]);
  const path = query.data?.path ?? null;
  return <ReviewWorkspace key={key} prRef={refInfo} branch={{
    key, path, pull,
    head: commitSha,
    base: data?.parent ?? "",
    mergeBase: data?.parent ?? "",
    remotes: [],
    files: data?.files ?? [],
    commit: { sha: commitSha, url: data?.url, fromPull },
    error: valid ? query.error : new Error("Review a commit using its full SHA."),
    updateAvailable: false,
    refreshing: query.isFetching,
    refresh: () => query.refetch(),
    back,
  }} />;
}

function commitAsReview(commit: CommitReview): PullDetail {
  const [subject, ...body] = commit.message.split("\n");
  return {
    id: 0, number: 0, state: "local", draft: false,
    title: subject || commit.sha,
    body: body.join("\n").trim() || null,
    user: { login: commit.author, id: 0, avatar_url: "", html_url: "" },
    created_at: commit.date, updated_at: commit.date, html_url: commit.url ?? "",
    head: { ref: commit.sha, sha: commit.sha, label: null },
    base: { ref: commit.parent ?? "", sha: commit.parent ?? "", label: null },
    mergeable: null, mergeable_state: null, merged: null, commits: null, labels: [], auto_merge: null,
    additions: commit.files.reduce((sum, file) => sum + file.additions, 0),
    deletions: commit.files.reduce((sum, file) => sum + file.deletions, 0),
    changed_files: commit.files.length,
  };
}
