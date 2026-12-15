export const DEFAULT_COMMENT_SHORTCUTS = { undo: "mod+z", redo: "mod+y" };
export const SHIFT_Z = "mod+shift+z";

export function commentShortcutLabel(shortcut: string) {
  const modifier = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl";
  return shortcut.split("+").map((part) => {
    if (part === "mod") return modifier;
    if (part === "alt") return "Alt";
    if (part === "shift") return "Shift";
    return part.toUpperCase();
  }).join("+");
}

export function canAssignCommentShortcut(shortcut: string) {
  // Keep typing, comment submission, dismissal and the native fullscreen key available.
  return /^(?:mod\+(?:alt\+)?|alt\+)(?:shift\+)?[a-z0-9]$/.test(shortcut);
}
