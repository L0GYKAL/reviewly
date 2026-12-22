import { expect, test } from "bun:test";
import type { PullFile } from "../src/effect/schema";
import { closeFinishedFolders, groupFolders, initialFolders, parents } from "../src/features/pr/folder-groups";

const files = ["docs/guide.md", "src/api/a.ts", "src/api/b.ts", "src/index.ts", "tests/a.ts", "README.md"]
  .map((filename) => ({ filename }) as PullFile);
const names = (layout: ReturnType<typeof groupFolders>) => layout.visible.map((file) => file.filename);

test("level zero keeps paths, level one closes top-level folders and retains root files", () => {
  expect(groupFolders(files, 0, []).visible).toEqual(files);
  const closed = groupFolders(files, 1, []);
  expect(names(closed)).toEqual(["README.md"]);
  expect(closed.before.get("README.md")?.map((row) => row.path)).toEqual(["docs", "src", "tests"]);
  expect(closed.members.get("src")).toHaveLength(3);
  expect(names(groupFolders(files, 1, ["src"]))).toEqual(["src/api/a.ts", "src/api/b.ts", "src/index.ts", "README.md"]);
  expect(groupFolders(files.slice(0, -1), 1, []).tail).toHaveLength(3);
});

test("nested groups expand independently and search reveals all ancestors of just the target", () => {
  expect(initialFolders(files, 1)).toEqual([]);
  expect(initialFolders(files, 2)).toEqual(["src"]);
  const nested = groupFolders(files, 2, initialFolders(files, 2));
  expect(names(nested)).toEqual(["src/index.ts", "README.md"]);
  expect(nested.before.get("src/index.ts")?.map((row) => row.path)).toEqual(["docs", "src", "src/api"]);
  expect(parents("src/api/v1/path.ts", 2)).toEqual(["src", "src/api"]);
  expect(names(groupFolders(files, 2, parents("src/api/a.ts", 2)))).toEqual(
    ["src/api/a.ts", "src/api/b.ts", "src/index.ts", "README.md"]);
});

test("auto-collapse climbs finished ancestors without changing viewed flags or hiding a composer", () => {
  const expanded = ["docs", "src", "src/api"];
  const layout = groupFolders(files, 2, expanded);
  const viewed = new Set(["src/api/a.ts"]);
  const folds = { "src/api/b.ts": { open: false, viewed: false } };
  const finish = (editing?: string) => closeFinishedFolders(layout, expanded, "src/api/b.ts", 2, viewed, folds, editing);
  expect(finish()).toEqual(["docs", "src"]);
  expect(finish("src/api/b.ts")).toEqual(expanded);
  viewed.add("src/index.ts");
  expect(finish()).toEqual(["docs"]);
  expect(viewed.has("src/api/b.ts")).toBe(false);
  expect(names(groupFolders(files, 2, expanded))).toContain("src/api/b.ts");
});

test("the tests-only mode remains distinct from a real Tests folder", () => {
  const collapsed = groupFolders(files, 0, [], "collapsed");
  expect(collapsed.tail[0].path).toBe("Tests");
  expect(names(collapsed)).not.toContain("tests/a.ts");
  expect(names(groupFolders(files, 0, [], "expanded")).at(-1)).toBe("tests/a.ts");
});
