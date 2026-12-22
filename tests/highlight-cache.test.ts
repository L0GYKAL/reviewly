import { expect, spyOn, test } from "bun:test";
import Prism from "prismjs";
import { highlightLine } from "../src/lib/lang";

test("highlight cache evicts by combined input and markup size before reaching 5000 lines", () => {
  const highlight = spyOn(Prism, "highlight").mockImplementation(() => "x".repeat(4096));
  try {
    const first = "first cache probe";
    highlightLine(first, "typescript");
    highlightLine(first, "typescript");
    expect(highlight).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 512; i++) highlightLine("cache probe " + i, "typescript");
    highlightLine(first, "typescript");
    expect(highlight).toHaveBeenCalledTimes(514);
  } finally {
    highlight.mockRestore();
  }
});
