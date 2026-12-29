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

/** Never imply continuity across hidden hunks or mix old and new line numbers. */
export function referencedSelection(source: SelectionSource, lines: SelectionLine[]): string {
  const blocks: string[] = [];
  for (let i = 0; i < lines.length;) {
    const first = lines[i];
    let end = i + 1;
    while (end < lines.length && lines[end].old === first.old &&
      lines[end].number === (first.number == null ? undefined : first.number + end - i)) end++;
    const text = lines.slice(i, end).map((line) => line.text).join("\n");
    const path = first.old ? source.previousPath || source.path : source.path;
    const location = first.number ? `:${first.number}${end > i + 1 ? "-" + lines[end - 1].number : ""}` : "";
    const revision = first.old ? source.previousRevision : source.revision;
    const details = [source.repo, revision && "@" + revision.slice(0, 12), first.old && "old", source.kind]
      .filter(Boolean).join(" ");
    const fence = "`".repeat((text.match(/`{3,}/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 3));
    blocks.push(`${path}${location}${details ? " [" + details + "]" : ""}\n${fence}\n${text}\n${fence}`);
    i = end;
  }
  return blocks.join("\n\n");
}
