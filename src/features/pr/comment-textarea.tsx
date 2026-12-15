import {
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  useLayoutEffect,
  useRef,
} from "react";

import { chord } from "@/app/keys";
import { usePrefs } from "@/effect/services/Prefs";
import { DEFAULT_COMMENT_SHORTCUTS, SHIFT_Z } from "@/lib/comment-shortcuts";
import { githubLinkMarkdown } from "@/lib/pr-links";

type Selection = Pick<HTMLTextAreaElement, "selectionStart" | "selectionEnd" | "selectionDirection">;
type Snapshot = Selection & { value: string };
type Edit = { type: string; at: number };

const snapshot = (input: HTMLTextAreaElement): Snapshot => ({
  value: input.value,
  selectionStart: input.selectionStart,
  selectionEnd: input.selectionEnd,
  selectionDirection: input.selectionDirection,
});

const isSequentialEdit = (type: string) =>
  ["insertText", "deleteContentBackward", "deleteContentForward", "insertCompositionText"].includes(type);

type Props = Omit<ComponentPropsWithoutRef<"textarea">, "value" | "onChange" | "onPaste"> & {
  value: string;
  onChange: (value: string) => void;
  formatGithubLinks?: boolean;
};

export function CommentTextarea({
  value,
  onChange,
  onKeyDown,
  formatGithubLinks = false,
  ...props
}: Props) {
  const { undo, redo } = usePrefs().commentShortcuts;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const before = useRef<Snapshot | null>(null);
  const lastEdit = useRef<Edit | null>(null);
  const current = useRef<Snapshot | null>(null);
  const restore = useRef<Selection | null>(null);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    if (current.current?.value !== value) {
      // A submitted or externally replaced draft starts a new editing history.
      past.current = [];
      future.current = [];
      lastEdit.current = null;
      before.current = null;
      current.current = snapshot(input);
    }
    const selection = restore.current;
    if (selection) {
      input.setSelectionRange(selection.selectionStart, selection.selectionEnd, selection.selectionDirection);
      restore.current = null;
    }
  }, [value]);

  const record = (previous: Snapshot, next: Snapshot, type: string) => {
    if (previous.value === next.value) return;
    const now = Date.now();
    const last = lastEdit.current;
    const sequential =
      isSequentialEdit(type) && last?.type === type && now - last.at < 750 &&
      previous.selectionStart === previous.selectionEnd &&
      previous.selectionStart === current.current?.selectionEnd;
    if (!sequential) {
      past.current.push(previous);
      if (past.current.length > 100) past.current.shift();
    }
    future.current = [];
    current.current = next;
    lastEdit.current = { type, at: now };
    onChange(next.value);
  };

  const move = (input: HTMLTextAreaElement, direction: "undo" | "redo") => {
    const [from, to] = direction === "undo" ? [past.current, future.current] : [future.current, past.current];
    const next = from.pop();
    if (!next) return;
    to.push(snapshot(input));
    current.current = next;
    lastEdit.current = null;
    restore.current = next;
    onChange(next.value);
  };

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onBeforeInput = (event: InputEvent) => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        if (!event.cancelable) return;
        event.preventDefault();
        move(input, event.inputType === "historyUndo" ? "undo" : "redo");
      } else {
        before.current = snapshot(input);
      }
    };
    input.addEventListener("beforeinput", onBeforeInput);
    return () => input.removeEventListener("beforeinput", onBeforeInput);
  });

  const handleKeys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.getModifierState("AltGraph")) return;
    const pressed = chord(event.nativeEvent, true);
    const isRedo = pressed === redo || (pressed === SHIFT_Z && redo === DEFAULT_COMMENT_SHORTCUTS.redo);
    if (pressed === undo || isRedo) {
      event.preventDefault();
      move(event.currentTarget, pressed === undo ? "undo" : "redo");
    } else if ([DEFAULT_COMMENT_SHORTCUTS.undo, DEFAULT_COMMENT_SHORTCUTS.redo, SHIFT_Z].includes(pressed)) {
      // After remapping, suppress the webview's original shortcut in this editor.
      event.preventDefault();
    } else {
      onKeyDown?.(event);
    }
  };

  return (
    <textarea
      {...props}
      ref={inputRef}
      value={value}
      onChange={(event) => {
        const previous = before.current ?? current.current;
        before.current = null;
        if (previous) {
          record(previous, snapshot(event.currentTarget), (event.nativeEvent as InputEvent).inputType ?? "");
        }
      }}
      onKeyDown={handleKeys}
      onPaste={(event) => {
        if (!formatGithubLinks) return;
        const text = event.clipboardData.getData("text/plain").trim();
        const link = /^https?:\/\/[^/]+\//.test(text) ? githubLinkMarkdown(text) : null;
        if (!link) return;
        event.preventDefault();
        const previous = snapshot(event.currentTarget);
        const { selectionStart: start, selectionEnd: end } = previous;
        const selected = value.slice(start, end);
        const insert = selected ? `[${selected}](${text})` : link;
        const caret = start + insert.length;
        const next: Snapshot = {
          value: value.slice(0, start) + insert + value.slice(end),
          selectionStart: caret,
          selectionEnd: caret,
          selectionDirection: "none",
        };
        if (next.value === previous.value) return;
        restore.current = next;
        record(previous, next, "insertFromPaste");
      }}
    />
  );
}
