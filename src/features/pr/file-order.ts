import { isTestFile } from "@/lib/focus";

const alphabetical = new Intl.Collator("en", { sensitivity: "base" });

function comparePaths(left: string[], right: string[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const leftIsFolder = index < left.length - 1;
    const rightIsFolder = index < right.length - 1;
    if (leftIsFolder !== rightIsFolder) return leftIsFolder ? -1 : 1;

    const a = left[index];
    const b = right[index];
    if (a !== b) return alphabetical.compare(a, b) || (a < b ? -1 : 1);
  }
  return 0;
}

/** Read the repository tree from top to bottom, with folders first at each level. */
export function orderByPath<T extends { filename: string }>(files: readonly T[]): T[] {
  return files
    .map((file) => ({ file, parts: file.filename.split("/") }))
    .sort((left, right) => comparePaths(left.parts, right.parts))
    .map(({ file }) => file);
}

/** Partition the current comparison without changing the order within either group. */
export function groupTestFiles<T extends { filename: string }>(
  files: readonly T[], mode?: "collapsed" | "expanded",
) {
  const source: T[] = [];
  const tests: T[] = [];
  for (const file of files) (isTestFile(file.filename) ? tests : source).push(file);
  if (!mode || !tests.length) return { tests, source: files, visible: files, all: files };
  const all = [...source, ...tests];
  return { tests, source, visible: mode === "expanded" ? all : source, all };
}
