import type { Root, RootContent } from "hast";
import { parsePatch } from "@/lib/diff";

// Reconstruct the exact comparison side from the patch. The current base
// branch may have moved since the PR forked. Never guess at mismatched hunks.
export function previousMarkdown(source: string, patch: string) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const previous: string[] = [];
  const oldLine = new Map<number, number>();
  let cursor = 0;
  const copy = () => {
    oldLine.set(cursor + 1, previous.length + 1);
    previous.push(lines[cursor++]);
  };
  const hunks = parsePatch(patch.replace(/\r\n/g, "\n"));
  if (!hunks.length) return null;
  for (const hunk of hunks) {
    const counts = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(hunk.header);
    if (!counts) return null;
    const removed = Number(counts[1] ?? 1);
    const added = Number(counts[2] ?? 1);
    const start = hunk.newStart - (added ? 1 : 0);
    if (start < cursor || start > lines.length) return null;
    while (cursor < start) copy();
    const before = previous.length;
    if (before !== hunk.oldStart - (removed ? 1 : 0)) return null;
    for (const line of hunk.lines) {
      if (line.kind === "hunk") continue;
      if (line.kind === "del") previous.push(line.text);
      else {
        if (lines[cursor] !== line.text) return null;
        if (line.kind === "context") copy();
        else cursor++;
      }
    }
    if (previous.length - before !== removed || cursor - start !== added) return null;
  }
  while (cursor < lines.length) copy();
  return { source: previous.join("\n"), oldLine };
}

function changed(node: RootContent, change: "removed" | "added"): RootContent {
  if (node.type !== "element") return node;
  return {
    type: "element", tagName: "div",
    properties: { dataChange: change, ariaLabel: change === "removed" ? "Previous" : "Current" },
    children: [node],
  };
}

// Both documents are parsed and sanitized independently. Match whole blocks
// so tables, lists, fenced code and Mermaid stay structurally intact.
export function mergeMarkdownBlocks(current: Root, previous: Root, oldLine: Map<number, number>) {
  const old = previous.children.filter((n) => n.type !== "text" || n.value.trim());
  const byLine = new Map(old.map((n, i) => [n.position?.start.line, i]));
  const result: RootContent[] = [];
  let cursor = 0;
  const pending: RootContent[] = [];
  function flush(end: number) {
    while (cursor < end) result.push(changed(old[cursor++], "removed"));
    for (const node of pending) result.push(changed(node, "added"));
    pending.length = 0;
  }
  for (const node of current.children) {
    if (node.type === "text" && !node.value.trim()) continue;
    const pos = node.position;
    const start = pos && oldLine.get(pos.start.line);
    const match = start && byLine.get(start);
    const prior = match != null ? old[match] : undefined;
    if (pos && start && match != null && match >= cursor && prior?.position &&
        oldLine.get(pos.end.line) === prior.position.end.line &&
        prior.position.end.line - start === pos.end.line - pos.start.line &&
        !hasChanges(pos.start.line, pos.end.line, oldLine)) {
      flush(match);
      result.push(node);
      cursor++;
    } else pending.push(node);
  }
  flush(old.length);
  current.children = result;
}

function hasChanges(start: number, end: number, oldLine: Map<number, number>) {
  for (let i = start; i <= end; i++) if (!oldLine.has(i)) return true;
  return false;
}
