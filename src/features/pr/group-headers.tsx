import { ChevronRight, Folder, FolderOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import type { FolderGroups } from "./folder-groups";

export function GroupHeaders({ groups, before, viewed }: {
  groups?: FolderGroups;
  before?: string;
  viewed: ReadonlySet<string>;
}) {
  if (!groups) return null;
  const rows = before ? groups.before.get(before) : groups.tail;
  return rows?.map(({ path, expanded, files }) => {
    const count = files.filter((file) => viewed.has(file.filename)).length;
    const editing = !!groups.editing && files.some((file) => file.filename === groups.editing);
    const Icon = expanded ? FolderOpen : Folder;
    return (
      <button key={path} type="button" aria-expanded={expanded} data-review-group={path}
        disabled={editing} title={editing ? "Finish editing the comment before collapsing" : path}
        onClick={() => groups.toggle(path)}
        className="flex h-9 w-full items-center gap-2 rounded-md border border-hair bg-desk px-2 text-xs text-ink-2 hover:bg-raise disabled:opacity-60">
        <ChevronRight className={cn("size-3.5 shrink-0", expanded && "rotate-90")} />
        <Icon className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="truncate">{path}</span>
        <span className="tnum ml-auto shrink-0 text-ink-3">{count}/{files.length} viewed</span>
      </button>
    );
  }) ?? null;
}
