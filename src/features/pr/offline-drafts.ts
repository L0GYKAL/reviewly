import type { PullFile } from "@/effect/schema";
import type { PrRef } from "@/effect/services/GitHub";

import { anchorDraft, mapDraft, type ComparisonRevision } from "./branch-review";
import type { PrReview } from "./review-state";
import type { Draft } from "./thread";

export function reviewRefForHost(key: string, host: string): PrRef | null {
  let repo: string;
  let number: number;
  if (host === "github.com") {
    const match = /^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/.exec(key);
    if (!match) return null;
    repo = match[1];
    number = Number(match[2]);
  } else {
    let parts: unknown;
    try { parts = JSON.parse(key); } catch { return null; }
    if (!Array.isArray(parts) || parts.length !== 4 || parts[0] !== "pull" ||
        parts[1] !== host || typeof parts[2] !== "string" || typeof parts[3] !== "number") return null;
    [,, repo, number] = parts;
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isSafeInteger(number) || number < 1) return null;
  const [owner, name] = repo.split("/");
  return { owner, repo: name, number };
}

export function publishableDrafts(
  review: Pick<PrReview, "drafts" | "headSha" | "viewedBaseSha" | "previousHead">,
  files: readonly PullFile[],
  revision: ComparisonRevision,
  login?: string,
) {
  const savedComparisonMatches = review.headSha === revision.head &&
    review.viewedBaseSha === revision.base && !review.previousHead;
  return review.drafts.flatMap((original) => {
    if ((original.login && original.login !== login) || original.needsPlacement || !original.body.trim()) return [];
    const mapped = original.anchor ? mapDraft(original, files, revision, true)
      : savedComparisonMatches ? anchorDraft(original, files, revision, true) : null;
    return mapped && !mapped.needsPlacement ? [{ original, mapped }] : [];
  });
}

const sameDraft = (left: Draft, right: Draft) =>
  left.key === right.key && left.body === right.body && left.path === right.path &&
  left.side === right.side && left.line === right.line && left.startLine === right.startLine;

export function sentDraftsRemaining(current: readonly Draft[], sent: readonly Draft[]) {
  const byKey = new Map(sent.map((draft) => [draft.key, draft]));
  return current.filter((draft) => {
    const original = byKey.get(draft.key);
    return !original || !sameDraft(draft, original);
  });
}

// Both foreground and background publication run in the main window.
const submissions = new Set<string>();
export function reserveDraftPublication(key: string): (() => void) | null {
  if (submissions.has(key)) return null;
  submissions.add(key);
  return () => { submissions.delete(key); };
}
