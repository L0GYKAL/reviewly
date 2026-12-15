import { expect, test } from "bun:test";
import { decodePrefs } from "@/effect/services/Prefs";
import { publishableDrafts, reviewRefForHost, sentDraftsRemaining } from "@/features/pr/offline-drafts";
import type { Draft } from "@/features/pr/thread";
import type { PullFile } from "@/effect/schema";

const draft: Draft = { key: "draft", path: "a.txt", side: "R", line: 1, body: "Please explain." };
const files: PullFile[] = [{
  filename: "a.txt", previous_filename: null, patch: "@@ -1 +1 @@\n-old\n+new", sha: null,
  status: "modified", additions: 1, deletions: 1, changes: 2,
}];
const revision = { head: "current-head", base: "current-base" };

test("automatic publication defaults on and respects a saved opt-out", () => {
  expect(decodePrefs({}).publishDraftsOnReconnect).toBe(true);
  expect(decodePrefs({ publishDraftsOnReconnect: false }).publishDraftsOnReconnect).toBe(false);
});

test("only real PR drafts on the active Github host can be published", () => {
  expect(reviewRefForHost("org/repo#7", "github.com")).toEqual({ owner: "org", repo: "repo", number: 7 });
  expect(reviewRefForHost('["commit-review","github.com","org","repo",7,"sha"]', "github.com")).toBeNull();
  expect(reviewRefForHost('["branch","repo","head","base"]', "github.com")).toBeNull();
  expect(reviewRefForHost('["pull","github.example.com","org/repo",7]', "github.com")).toBeNull();
});

test("legacy drafts require the saved comparison to match and a publishable line", () => {
  const state = { drafts: [draft], headSha: revision.head, viewedBaseSha: revision.base, previousHead: null };
  expect(publishableDrafts(state, files, revision)).toHaveLength(1);
  expect(publishableDrafts(state, files, { ...revision, head: "moved" })).toHaveLength(0);
  expect(publishableDrafts({ ...state, drafts: [{ ...draft, line: 10 }] }, files, revision)).toHaveLength(0);
});

test("resolving a confirmed send preserves a draft edited while it was in flight", () => {
  expect(sentDraftsRemaining([draft], [draft])).toEqual([]);
  const edited = { ...draft, body: "Edited while sending" };
  expect(sentDraftsRemaining([edited], [draft])).toEqual([edited]);
});
