import { useRef, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from "react";
import { referencedSelection, type SelectionLine } from "@/lib/selection-reference";
import { toast } from "@/app/toast";
import { copySelectionText } from "@/lib/clipboard";

const ignored = 'input, textarea, select, button, [contenteditable], [role="textbox"], [role="button"]';
const content = ".prose-reviewly, .diff-code-cell, [data-review-code], [data-source-heading]";

function source(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement;
  return element?.closest(ignored) ? null : element?.closest(content);
}

/** Clip highlighted tokens to the exact first/last characters, preserving indentation. */
function selectedLine(range: Range, code: Element) {
  const part = document.createRange();
  part.selectNodeContents(code);
  if (part.compareBoundaryPoints(Range.START_TO_START, range) < 0)
    part.setStart(range.startContainer, range.startOffset);
  if (part.compareBoundaryPoints(Range.END_TO_END, range) > 0)
    part.setEnd(range.endContainer, range.endOffset);
  return part.toString();
}

function formatSelection(start: Element, lines: SelectionLine[], includeSource: boolean) {
  const text = lines.map((line) => line.text).join("\n");
  if (!includeSource || !text) return text;
  const data = start.closest<HTMLElement>("[data-source-path]")?.dataset;
  if (!data?.sourcePath) return text;
  const prose = start.matches(".prose-reviewly");
  const kind = prose ? (start.closest('[aria-label="Rendered Markdown"]') ? "Markdown" : "comment")
    : data.sourceKind;
  return referencedSelection({
    path: data.sourcePath, previousPath: data.previousPath, repo: data.sourceRepo,
    revision: data.revision, previousRevision: data.previousRevision, kind,
  }, lines);
}

function lineAt(code: Element, text: string): SelectionLine {
  const data = code.closest<HTMLElement>("[data-source-line], [data-line]")?.dataset;
  return { text, number: Number(data?.sourceLine ?? data?.line) || undefined, old: data?.side === "L" };
}

export function reviewSelection(root: Element, includeSource = false): string | undefined {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const start = source(selection.anchorNode);
  const end = source(selection.focusNode);
  if (!start || !end || !root.contains(start) || !root.contains(end)) return;
  if (start.matches(".prose-reviewly, [data-source-heading]")) {
    if (start === end) return formatSelection(start, [{ text: selection.toString() }], includeSource);
    return;
  }
  const range = selection.getRangeAt(0);
  if (start === end && start.matches("[data-review-code]"))
    return formatSelection(start, [lineAt(start, range.toString())], includeSource);
  const container = start.closest("table, [data-source-preview]");
  if (!container || container !== end.closest("table, [data-source-preview]")) return;
  const side = start.closest("td")?.getAttribute("data-side");
  const lines: SelectionLine[] = [];
  for (const code of container.querySelectorAll("[data-review-code]")) {
    if (!range.intersectsNode(code)) continue;
    if (side && code.closest("td")?.getAttribute("data-side") !== side) continue;
    lines.push(lineAt(code, selectedLine(range, code)));
  }
  return formatSelection(start, lines, includeSource);
}

function copy(root: Element, includeSource: boolean) {
  const text = reviewSelection(root, includeSource);
  if (text) void copySelectionText(text).catch(() => toast.say("Couldn’t copy selection"));
}

// Use completed gestures only. Rerenders and programmatic selection changes must
// never overwrite the clipboard while a review or an editor is being restored.
export function useCopyOnSelection(enabled: boolean, includeSource: boolean) {
  const selecting = useRef(false);
  if (!enabled) return {};
  return {
    onMouseDownCapture(event: MouseEvent<HTMLElement>) {
      selecting.current = event.button === 0 && !!source(event.target as Node);
    },
    onMouseUpCapture(event: MouseEvent<HTMLElement>) {
      const started = selecting.current;
      selecting.current = false;
      if (started && event.button === 0) copy(event.currentTarget, includeSource);
    },
    onKeyUpCapture(event: KeyboardEvent<HTMLElement>) {
      if (event.shiftKey && /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(event.key)
        && !(event.target as Element).closest(ignored)) copy(event.currentTarget, includeSource);
    },
    onCopyCapture(event: ClipboardEvent<HTMLElement>) {
      if ((event.target as Element).closest(ignored)) return;
      const text = reviewSelection(event.currentTarget);
      if (!text) return;
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
    },
  };
}
