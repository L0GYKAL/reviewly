import { expect, test } from "bun:test";
import { agentTab } from "../src/lib/agent-tabs";
import { fromLocalId } from "../src/lib/local-id";
import { reviewTabFromHref } from "../src/lib/review-tabs";

const resolve = (data: Record<string, unknown>) => agentTab(data, "github.com", []);
test("agent worktree targets round trip and distinguish bases", () => {
  const req = { op: "branch", path: "/tmp/é work", head: "refs/heads/fix/a+b#c", base: "refs/remotes/origin/main" };
  const branch = resolve(req)!;
  expect(fromLocalId(branch.localId!)).toBe(req.path);
  expect(reviewTabFromHref(branch.href)).toEqual(branch);
  expect(resolve({ ...req, base: "refs/heads/main" })?.key).not.toBe(branch.key);
  expect(resolve({ ...req, base: req.head })).toBeNull();
  expect(agentTab({ op: "focus", key: branch.key }, "github.com", [branch])).toBe(branch);
});
test("agent targets include local and PR commits and reject arbitrary navigation", () => {
  const sha = "a".repeat(40);
  const pr = { op: "pr", number: 7, repo: "org/project" };
  expect(resolve(pr)?.href).toBe("/pr/org/project/7");
  expect(resolve({ ...pr, sha })?.href).toBe("/pr/org/project/7/commit/" + sha);
  expect(resolve({ op: "commit", path: "/tmp/repo", sha })?.href).toEndWith("/commit/" + sha);
  expect(resolve({ ...pr, host: "other.example" })).toBeNull();
  expect(resolve({ ...pr, repo: "org/.." })).toBeNull();
  expect(resolve({ op: "href", href: "/settings" })).toBeNull();
});
