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

test("pressure trims already cached tabs, respects active observers and recovers", () => {
  const client = new QueryClient();
  const memory = limitReviewMemory(client);
  const keys = Array.from({ length: 8 }, (_, i) => ["branch-review", "path", i, "main"]);
  const active = new QueryObserver(client, { queryKey: keys[0], enabled: false });
  const unsubscribe = active.subscribe(() => {});
  const size = 1024 * 1024;
  keys.forEach((key, i) => client.setQueryData(key, { files: [{ patch: String(i).repeat(size) }] }));
  const retained = () => keys.filter((key) => client.getQueryData(key));
  expect(retained()).toHaveLength(8);
  memory.trim(size, 60_000);
  expect(retained()).toEqual([keys[0], keys[7]]);
  memory.trim(0, 0);
  expect(retained()).toEqual([keys[0]]);
  unsubscribe();
  expect(retained()).toHaveLength(0);
  memory.trim(size, 60_000);
  client.setQueryData(keys[1], { files: [{ patch: "new" }] });
  expect(retained()).toEqual([keys[1]]);
  memory.trim(size, 60_000, Date.now() + 60_001);
  expect(retained()).toHaveLength(0);
  memory();
  client.clear();
});

test("in-flight review survives eviction and returns data even with no retention", async () => {
  const client = new QueryClient();
  const memory = limitReviewMemory(client);
  const key = ["pull", "org", "repo", 3, "snapshot"];
  const snapshot = { files: [{ patch: "manual review" }] };
  const result = client.fetchQuery({ queryKey: key, queryFn: async () => snapshot });
  memory.trim(0, 0);
  expect(client.isFetching()).toBe(1);
  expect(await result).toEqual(snapshot);
  expect(client.getQueryData(key)).toBeUndefined();
  memory();
  client.clear();
});
