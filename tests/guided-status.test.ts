import { expect, test } from "bun:test";
import { guidedStatus } from "../src/lib/guided-status";
import { guidedPrompt, chatPrompt } from "../src/features/pr/ai";
import type { PullFile } from "../src/effect/schema";

test("Codex reports activity before delivering its final answer", () => {
  expect(guidedStatus(0, 0, null)).toBe("Starting review…");
  expect(guidedStatus(0, 0, { phase: "thinking", provider: "codex" })).toBe("Analyzing the diff…");
  expect(guidedStatus(0, 0, { phase: "command", provider: "codex" })).toBe("Running a local command…");
  expect(guidedStatus(0, 0, { phase: "complete", provider: "codex" })).toBe("Preparing review stops…");
  expect(guidedStatus(0, 90, null)).toBe("90 characters received");
  expect(guidedStatus(2, 90, null)).toBe("2 stops so far");
});


test("guided walkthrough only serializes supplied patches while Ask retains its context", () => {
  const file = { filename: "src/one.ts", additions: 1, deletions: 0,
    patch: "@@ -0,0 +1 @@\n+export const n = 1", privateNote: "private reviewer text" } as unknown as PullFile;
  const prompt = guidedPrompt([file]);
  expect(prompt).toContain(file.filename);
  expect(prompt).toContain(file.patch!);
  expect(prompt).not.toContain("private reviewer text");
  expect(prompt).not.toContain("CLONE PRESENT");
  const chat = chatPrompt("full review context", [], "Check callers", { instructions: "deeper checks", hasClone: true });
  expect(chat).toContain("full review context");
  expect(chat).toContain("deeper checks");
});
