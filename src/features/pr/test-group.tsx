import { ChevronRight, FlaskConical } from "lucide-react";
import type { PullFile } from "@/effect/schema";
import { cn } from "@/lib/utils";

export interface TestGroup {
  tests: readonly PullFile[];
  expanded: boolean;
  editing: boolean;
  toggle: () => void;
}

export function TestGroupButton({ group, viewed }: { group: TestGroup; viewed: ReadonlySet<string> }) {
  const count = group.tests.filter((file) => viewed.has(file.filename)).length;
  return (
    <button
      type="button"
      aria-expanded={group.expanded}
      disabled={group.editing}
      title={group.editing ? "Finish editing the test comment before collapsing" : undefined}
      onClick={group.toggle}
      className="flex h-9 w-full items-center gap-2 rounded-md border border-hair bg-desk px-2 text-xs text-ink-2 hover:bg-raise disabled:opacity-60"
    >
      <ChevronRight className={cn("size-3.5", group.expanded && "rotate-90")} />
      <FlaskConical className="size-3.5" />
      Tests
      <span className="tnum ml-auto text-ink-3">{count}/{group.tests.length} viewed</span>
    </button>
  );
}
