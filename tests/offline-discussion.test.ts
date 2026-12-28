import { expect, test } from "bun:test";
import { offlineDiscussion } from "@/lib/offline-discussion";
import { buildThreads } from "@/features/pr/model";

const user = { id: 1, login: "reader", avatar_url: "", html_url: "" };
const comment = {
  user, id: 1, path: "src/a.ts", line: 42, side: "RIGHT", original_line: 40,
  commit_id: "abc", body: "Inline", html_url: "", created_at: "2026-01-01",
  updated_at: "2026-01-02", pull_request_review_id: 1, diff_hunk: null, in_reply_to_id: null,
};
const saved = {
  comments: [comment, { ...comment, id: 2, body: "Reply", in_reply_to_id: 1 }],
  threads: [{ id: "T", is_resolved: true, path: comment.path, line: 42, original_line: 40, comment_ids: [1, 2] }],
  reviews: [{ id: 1, user, body: "Review", state: "COMMENTED", html_url: "", submitted_at: null, commit_id: "abc" }],
  discussion: [{ ...comment, body: "PR discussion" }],
};

test("a cold cache restores inline replies, resolved state, reviews and discussion", () => {
  const cached = offlineDiscussion(JSON.parse(JSON.stringify(saved)));
  const threads = buildThreads(cached.comments!, cached.threads!);
  expect(threads).toHaveLength(1);
  expect(threads[0]).toMatchObject({ nodeId: "T", line: 42, resolved: true, path: "src/a.ts" });
  expect(threads[0].comments.map(c => c.body)).toEqual(["Inline", "Reply"]);
  expect(cached.discussion?.[0].body).toBe("PR discussion");
  expect(cached.reviews?.[0].body).toBe("Review");
});

test("legacy caches, empty lists and damage to one section are independent", () => {
  expect(offlineDiscussion(undefined).comments).toBeUndefined();
  const cached = offlineDiscussion({ ...saved, threads: [null], discussion: [] });
  expect(cached.threads).toBeUndefined();
  expect(cached.comments).toHaveLength(2);
  expect(cached.discussion).toEqual([]);
});
