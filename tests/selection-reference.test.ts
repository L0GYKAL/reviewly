import { expect, test } from "bun:test";
import { decodePrefs } from "../src/effect/services/Prefs";
import { referencedSelection } from "../src/lib/selection-reference";

const source = { path: "src/lib/Price.sol", repo: "org/contracts#8", revision: "0123456789abcdef" };

test("selection source setting remains independent of automatic copy", () => {
  expect(decodePrefs({ copyOnSelection: false }).copyOnSelection).toBe(false);
  expect(decodePrefs({ copyOnSelection: true }).copyWithSource).toBe(true);
  expect(decodePrefs({ copyWithSource: false }).copyWithSource).toBe(false);
});

test("paths are relative and source lines preserve blank lines and indentation", () => {
  const block = referencedSelection(source, [
    { text: "partial", number: 8 }, { text: "", number: 9 }, { text: "  price", number: 10 },
  ]);
  expect(block).toBe("src/lib/Price.sol:8-10 [org/contracts#8 @0123456789ab]\n```\npartial\n\n  price\n```");
});

test("rename and mixed diff ranges use the right sides and skip hidden lines", () => {
  const block = referencedSelection({ ...source, previousPath: "old.sol", previousRevision: "abcd" }, [
    { old: true, number: 10, text: "old" }, { number: 11, text: "new" }, { number: 60, text: "more" },
  ]);
  expect(block.split("\n\n").map((part) => part.split("\n")[0])).toEqual([
    "old.sol:10 [org/contracts#8 @abcd old]",
    "src/lib/Price.sol:11 [org/contracts#8 @0123456789ab]",
    "src/lib/Price.sol:60 [org/contracts#8 @0123456789ab]",
  ]);
  expect(referencedSelection(source, [{ number: 1, old: true, text: "gone" }])).not.toContain("@");
});

test("Markdown snippets can contain fences and omit unknown line numbers", () => {
  expect(referencedSelection({ path: "README.md", kind: "Markdown" }, [{ text: "```" }]))
    .toBe("README.md [Markdown]\n````\n```\n````");
});
