export interface SelectionLine {
  text: string;
  number?: number;
  old?: boolean;
}

export interface SelectionSource {
  path: string;
  previousPath?: string;
  repo?: string;
  revision?: string;
  previousRevision?: string;
  kind?: string;
}

/** File headers and selections share the same repository and revision label. */
export function fileReference(source: SelectionSource, old = false, start?: number, end?: number): string {
  const path = old ? source.previousPath || source.path : source.path;
  const revision = old ? source.previousRevision : source.revision;
  const location = start ? `:${start}${end && end > start ? "-" + end : ""}` : "";
  const details = [source.repo, revision && "@" + revision.slice(0, 12), old && "old", source.kind]
    .filter(Boolean).join(" ");
  return `${path}${location}${details ? " [" + details + "]" : ""}`;
}

/** Never imply continuity across hidden hunks or mix old and new line numbers. */
export function referencedSelection(source: SelectionSource, lines: SelectionLine[]): string {
  const blocks: string[] = [];
  for (let i = 0; i < lines.length;) {
    const first = lines[i];
    let end = i + 1;
    while (end < lines.length && lines[end].old === first.old &&
      lines[end].number === (first.number == null ? undefined : first.number + end - i)) end++;
    const text = lines.slice(i, end).map((line) => line.text).join("\n");
    const reference = fileReference(source, first.old, first.number, lines[end - 1].number);
    const fence = "`".repeat((text.match(/`{3,}/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 3));
    blocks.push(`${reference}\n${fence}\n${text}\n${fence}`);
    i = end;
  }
  return blocks.join("\n\n");
}
