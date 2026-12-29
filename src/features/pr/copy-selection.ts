import { useRef, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from "react";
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

export function reviewSelection(root: Element, selection = window.getSelection()): string | undefined {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const start = source(selection.anchorNode);
  const end = source(selection.focusNode);
  if (!start || !end || !root.contains(start) || !root.contains(end)) return;
  if (start.matches(".prose-reviewly, [data-source-heading]")) {
    if (start === end) return selection.toString();
    return;
  }
  const range = selection.getRangeAt(0);
  if (start === end && start.matches("[data-review-code]")) return range.toString();
  const container = start.closest("table, [data-source-preview]");
  if (!container || container !== end.closest("table, [data-source-preview]")) return;
  const side = start.closest("td")?.getAttribute("data-side");
  const lines: string[] = [];
  for (const code of container.querySelectorAll("[data-review-code]")) {
    if (!range.intersectsNode(code)) continue;
    if (side && code.closest("td")?.getAttribute("data-side") !== side) continue;
    lines.push(selectedLine(range, code));
  }
  return lines.join("\n");
}

function copy(root: Element) {
  const text = reviewSelection(root);
  if (text) void copySelectionText(text).catch(() => toast.say("Couldn’t copy selection"));
}

// Use completed gestures only. Rerenders and programmatic selection changes must
// never overwrite the clipboard while a review or an editor is being restored.
export function useCopyOnSelection(enabled: boolean) {
  const selecting = useRef(false);
  if (!enabled) return {};
  return {
    onMouseDownCapture(event: MouseEvent<HTMLElement>) {
      selecting.current = event.button === 0 && !!source(event.target as Node);
    },
    onMouseUpCapture(event: MouseEvent<HTMLElement>) {
      const started = selecting.current;
      selecting.current = false;
      if (started && event.button === 0) copy(event.currentTarget);
    },
    onKeyUpCapture(event: KeyboardEvent<HTMLElement>) {
      if (event.shiftKey && /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(event.key)
        && !(event.target as Element).closest(ignored)) copy(event.currentTarget);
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
