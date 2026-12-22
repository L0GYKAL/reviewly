import { expect, test } from "bun:test";
import { groupTestFiles, orderByPath } from "../src/features/pr/file-order";

test("review order follows alphabetical folders first at every level", () => {
  const paths = [
    "README.md",
    "tests/a.ts",
    "src/z.ts",
    "scripts/deploy.sh",
    "src/lib/inner.ts",
    "docs/guide.md",
    "src/deps/one.ts",
    "scripts/check.sh",
    "src/A.ts",
    "package.json",
  ];
  const files = paths.map((filename) => ({ filename }));

  expect(orderByPath(files).map((file) => file.filename)).toEqual([
    "docs/guide.md",
    "scripts/check.sh",
    "scripts/deploy.sh",
    "src/deps/one.ts",
    "src/lib/inner.ts",
    "src/A.ts",
    "src/z.ts",
    "tests/a.ts",
    "package.json",
    "README.md",
  ]);
  expect(files.map((file) => file.filename)).toEqual(paths);
});

test("keeps differently cased directories separate", () => {
  const files = ["src/z.ts", "Src/b.ts", "src/a.ts", "Src/c.ts"].map((filename) => ({ filename }));
  expect(orderByPath(files).map((file) => file.filename)).toEqual([
    "Src/b.ts",
    "Src/c.ts",
    "src/a.ts",
    "src/z.ts",
  ]);
});

test("grouping is opt-in and keeps hidden tests searchable in review order", () => {
  const files = ["src/A.test.ts", "src/A.ts", "test/B.t.sol", "README.md"].map((filename) => ({ filename }));
  const [a, source, b, readme] = files;
  expect(groupTestFiles(files).visible).toBe(files);
  const closed = groupTestFiles(files, "collapsed");
  expect(closed.visible).toEqual([source, readme]);
  expect(closed.tests).toEqual([a, b]);
  expect(closed.all).toEqual([source, readme, a, b]);
  const open = groupTestFiles(files, "expanded");
  expect(open.visible).toEqual(closed.all);
  expect(open.visible[2]).toBe(a);
  expect(files).toEqual([a, source, b, readme]);
});

test("test-only and source-only reviews keep their full file lists", () => {
  const tests = ["Tests/helpers.ts", "src/Pool.t.sol", "test_config.py", "util_test.go", "src/auth.spec.tsx"]
    .map((filename) => ({ filename }));
  const hidden = groupTestFiles(tests, "collapsed");
  expect(hidden.visible).toEqual([]);
  expect(hidden.all).toEqual(tests);
  expect(groupTestFiles(tests, "expanded").visible).toEqual(tests);
  const source = ["contracts/Pool.sol", "src/latest.ts", "scripts/testnet/deploy.ts"].map((filename) => ({ filename }));
  expect(groupTestFiles(source, "collapsed").visible).toBe(source);
});
