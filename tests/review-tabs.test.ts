import { expect, test } from "bun:test";

import { toLocalId } from "@/lib/local-id";
import { reopenReview, rememberReviewTab, resumeReviewSession, reviewAccount, reviewTabFromHref } from "@/lib/review-tabs";

const repository = toLocalId("/work/project");
const comparison = (head: string, base: string) =>
  `/local/${repository}/review?${new URLSearchParams({ head, base })}`;

test("keeps two different branch and base combinations in the same checkout", () => {
  const first = reviewTabFromHref(comparison("refs/heads/fix/first", "refs/heads/main"))!;
  const second = reviewTabFromHref(comparison("refs/heads/fix/first", "refs/remotes/origin/main"))!;
  expect(first.label).toBe("fix/first → main");
  expect(second.label).toBe("fix/first → origin/main");
  expect(rememberReviewTab([first], second)).toEqual([first, second]);
  expect(rememberReviewTab([first, second], first)).toEqual([first, second]);
});

test("does not open a tab for branch setup, an invalid comparison or an unrelated route", () => {
  expect(reviewTabFromHref(`/local/${repository}/review`)).toBeNull();
  expect(reviewTabFromHref(comparison("refs/heads/main", "refs/heads/main"))).toBeNull();
  expect(reviewTabFromHref("//example.org/pr/Org/project/20")).toBeNull();
  expect(reviewTabFromHref("/\n/example.org/pr/Org/project/20")).toBeNull();
  expect(reviewTabFromHref("/settings")).toBeNull();
});

test("uses one PR tab across list origins and remembers the most recent link", () => {
  const inbox = reviewTabFromHref("/pr/Org/project/20?from=inbox")!;
  const list = reviewTabFromHref("/pr/org/project/20?from=prs")!;
  expect(inbox.key).toBe(list.key);
  expect(rememberReviewTab([inbox], list)).toEqual([list]);
});

test("commit reviews open independently of their parent PR and other commits", () => {
  const sha = "ab".repeat(20);
  const local = reviewTabFromHref(`/local/worktree/commit/${sha}`);
  const remote = reviewTabFromHref(`/pr/acme/ledger/3/commit/${sha}`);
  const pr = reviewTabFromHref("/pr/acme/ledger/3");
  expect(local?.localId).toBe("worktree");
  expect(remote?.label).toContain(sha.slice(0, 7));
  expect(remote?.key).not.toBe(pr?.key);
  expect(reviewTabFromHref("/pr/acme/ledger/3/commit/main")).toBeNull();
});

test("reopens the last tab even with no visible tab bar, then restores previous positions", () => {
  const pr = reviewTabFromHref("/pr/org/project/20?from=prs")!;
  const branch = reviewTabFromHref(comparison("refs/heads/fix", "refs/remotes/origin/main"))!;
  const commit = reviewTabFromHref(`/local/${repository}/commit/${"ab".repeat(20)}`)!;
  const last = reopenReview([], [{ tab: branch, index: 1 }, { tab: pr, index: 0 }, { tab: commit, index: 0 }])!;
  expect(last.tabs).toEqual([commit]);
  const previous = reopenReview(last.tabs, last.closed)!;
  expect(previous.tab.href).toBe(pr.href);
  const first = reopenReview(previous.tabs, previous.closed)!;
  expect(first.tabs).toEqual([pr, branch, commit]);
  expect(reopenReview(first.tabs, first.closed)).toBeNull();
});

test("skips a manually reopened PR without duplicating it or replacing its current link", () => {
  const current = reviewTabFromHref("/pr/org/project/20?from=prs")!;
  const old = reviewTabFromHref("/pr/Org/project/20?from=inbox")!;
  const commit = reviewTabFromHref(`/pr/org/project/20/commit/${"ab".repeat(20)}`)!;
  const next = reopenReview([current], [{ tab: commit, index: 1 }, { tab: old, index: 0 }])!;
  expect(next.tabs).toEqual([current, commit]);
  expect(next.closed).toEqual([]);
});

test("an offline restart followed by login restores the other tabs and keeps new reviews", () => {
  const account = reviewAccount("GitHub.com", "SAM");
  const pending = reviewAccount("github.com");
  const pr = reviewTabFromHref("/pr/org/repo/42")!;
  const branch = reviewTabFromHref(comparison("refs/heads/fix", "refs/heads/main"))!;
  const commit = reviewTabFromHref(`/local/${repository}/commit/${"ab".repeat(20)}`)!;
  const saved = { account, tabs: [branch, pr], closed: [] };
  const offline = resumeReviewSession(pending, pending, null, saved, pr);
  expect(offline.tabs).toEqual([pr]);
  const more = resumeReviewSession(pending, pending, offline, saved, commit);
  const online = resumeReviewSession(account, pending, more, saved, commit);
  expect(online.tabs).toEqual([branch, pr, commit]);
  expect(resumeReviewSession(account, pending, online, saved, commit)).toBe(online);
  expect(resumeReviewSession(account, pending, null, null, pr).tabs).toEqual([pr]);
});

test("reconnect respects explicit closes and does not restore a different account's saved tabs", () => {
  const account = reviewAccount("github.com", "sam");
  const pending = reviewAccount("github.com");
  const pr = reviewTabFromHref("/pr/org/repo/42")!;
  const other = reviewTabFromHref("/pr/org/repo/12")!;
  const saved = { account, tabs: [pr, other], closed: [] };
  const offline = { account: pending, tabs: [], closed: [{ index: 0, tab: pr }] };
  expect(resumeReviewSession(account, pending, offline, saved, null).tabs).toEqual([other]);
  expect(resumeReviewSession(reviewAccount("github.com", "pat"), pending, null, saved, null).tabs).toEqual([]);
});
