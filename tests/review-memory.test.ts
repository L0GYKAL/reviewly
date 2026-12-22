import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { limitReviewMemory } from "../src/lib/review-memory";

test("review memory budget evicts unused payloads but protects observed and offline-only state", () => {
  const client = new QueryClient();
  const stop = limitReviewMemory(client, 10);
  const active = ["pull", "org", "repo", 1, "files"];
  const observer = new QueryObserver(client, { queryKey: active, enabled: false });
  const unsubscribe = observer.subscribe(() => {});
  const comments = ["pull", "org", "repo", 1, "review-comments"];
  const files = [{ patch: "12345678" }];
  client.setQueryData(active, files);
  client.setQueryData(comments, files);
  const keys = [
    ["pull", "org", "repo", 2, "snapshot"],
    ["offline-review", "host", "org", "repo", 2],
    ["branch-review", "path", "head", "base"],
    ["commit-review", "sha"],
    ["file-content", "org/repo", "sha", "file"],
  ];
  for (const key of keys) {
    client.setQueryData(key, key[0] === "file-content" ? "12345678" :
      key[0] === "commit-review" ? { commit: { files } } : { files });
  }
  for (const key of keys.slice(0, -1)) expect(client.getQueryData(key)).toBeUndefined();
  expect(client.getQueryData(keys.at(-1)!)).toBe("12345678");
  expect(client.getQueryData(active)).toEqual(files);
  unsubscribe();
  expect(client.getQueryData(keys.at(-1)!)).toBeUndefined();
  expect(client.getQueryData(active)).toEqual(files);
  expect(client.getQueryData(comments)).toEqual(files);
  stop();
  client.clear();
});

test("evicting PR files also expires the matching revision metadata", () => {
  const client = new QueryClient();
  const stop = limitReviewMemory(client, 4);
  const key = ["pull", "org", "repo", 2];
  client.setQueryData([...key, "detail"], { head: { sha: "old" } });
  client.setQueryData([...key, "files"], [{ patch: "too large" }]);
  expect(client.getQueryData([...key, "files"])).toBeUndefined();
  expect(client.getQueryData([...key, "detail"])).toBeUndefined();
  stop();
  client.clear();
});
