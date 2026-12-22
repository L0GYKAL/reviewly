import type { PullFile } from "@/effect/schema";
import { groupTestFiles } from "./file-order";

export type GroupHeader = {
  path: string;
  files: readonly PullFile[];
  expanded: boolean;
};

export function parents(path: string, depth: number) {
  const result: string[] = [];
  for (let i = path.indexOf("/"); i >= 0 && result.length < depth; i = path.indexOf("/", i + 1)) {
    result.push(path.slice(0, i));
  }
  return result;
}

// Show the chosen depth immediately. A shallow folder without children
// remains a closed group even when other parts of the tree go deeper.
export function initialFolders(files: readonly PullFile[], depth: number) {
  const expanded = new Set<string>();
  if (depth > 1) {
    for (const file of files) {
      const paths = parents(file.filename, depth);
      for (const parent of paths.slice(0, -1)) expanded.add(parent);
    }
  }
  return [...expanded];
}

// Keep headers adjacent to the next visible file, or at the end if all
// remaining groups are closed. Headers never become fake reviewable files.
export function groupFolders(files: readonly PullFile[], depth: number, expanded: readonly string[],
  tests?: "expanded" | "collapsed") {
  const grouped = groupTestFiles(files, tests);
  const before = new Map<string, GroupHeader[]>();
  let pending: GroupHeader[] = [];
  const visible: PullFile[] = [];
  const open = new Set(expanded);
  const members = new Map<string, PullFile[]>();
  const shown = new Set<string>();
  if (!depth && !tests) {
    return { before, tail: pending, visible: files, members, all: files, tests: grouped.tests, testsOnly: false };
  }
  const testFiles = new Set(tests ? grouped.tests : []);
  for (const file of grouped.all) {
    let hidden = false;
    const paths = testFiles.has(file) ? ["Tests"] : parents(file.filename, depth);
    for (const path of paths) {
      const children = members.get(path) ?? [];
      members.set(path, children);
      children.push(file);
      if (hidden) continue;
      const expanded = tests ? tests === "expanded" : open.has(path);
      if (!shown.has(path)) {
        pending.push({ path, files: children, expanded });
        shown.add(path);
      }
      hidden = !expanded;
    }
    if (hidden) continue;
    if (pending.length) before.set(file.filename, pending);
    pending = [];
    visible.push(file);
  }
  return { before, tail: pending, visible, members, all: grouped.all, tests: grouped.tests, testsOnly: !!tests };
}

export type FolderGroups = ReturnType<typeof groupFolders> & {
  editing?: string;
  toggle: (path: string) => void;
  reveal: (path: string) => void;
};

// Run on an explicit file close, never just because a folder was reopened.
export function closeFinishedFolders(
  layout: ReturnType<typeof groupFolders>, expanded: readonly string[] | undefined,
  path: string, depth: number, viewed: ReadonlySet<string>,
  folds: Readonly<Record<string, { open: boolean; viewed: boolean }>>, editing?: string,
) {
  if (!expanded?.length) return expanded;
  const open = new Set(expanded);
  for (const folder of parents(path, depth).reverse()) {
    const files = layout.members.get(folder);
    if (!files || files.some(({ filename }) => {
      if (filename === editing) return true;
      if (viewed.has(filename)) return false;
      const fold = folds[filename];
      return !fold || fold.open || fold.viewed;
    })) break;
    open.delete(folder);
  }
  return open.size === expanded.length ? expanded : [...open];
}
