import { useAgentTabs } from "./use-agent-tabs";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Layers, GitBranch, GitPullRequest, Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { chord, useKeyScope } from "@/app/keys";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/effect/services/Auth";
import { usePrefs } from "@/effect/services/Prefs";
import { persistedStore, useStore } from "@/effect/store";
import { APP_STORE } from "@/lib/edition";
import {
  rememberReviewTab, reopenReview, resumeReviewSession, reviewAccount,
  type ReviewSession, type ReviewTab, reviewTabFromHref,
} from "@/lib/review-tabs";
import { hasBackend } from "@/effect/Tauri";
import { readRepoPrs } from "@/lib/prs-db";
import { groupReviewTabs, tabRepositories, type StackMember } from "@/lib/review-tab-stacks";
import { cn } from "@/lib/utils";

const foldedStacks = persistedStore<readonly string[]>("reviewly.folded-stacks", [], (raw) =>
  Array.isArray(raw) ? raw.filter((id) => typeof id === "string") : [],
);

async function stackMembers(repo: string): Promise<StackMember[]> {
  const pulls = await readRepoPrs(repo);
  return pulls.flatMap((pull) => pull.stack ? [{
    key: `/pr/${repo.toLowerCase()}/${pull.number}`,
    repo, stack: pull.stack.number, position: pull.stack.position,
  }] : []);
}

const savedTabs = persistedStore<ReviewSession | null>("reviewly.open-reviews", null, (raw) => {
  if (typeof raw !== "object" || raw === null || !("account" in raw) ||
      typeof raw.account !== "string" || !("hrefs" in raw) || !Array.isArray(raw.hrefs)) return null;
  const tabs = raw.hrefs.reduce<ReadonlyArray<ReviewTab>>((previous, href) => {
    const tab = reviewTabFromHref(href);
    return tab && !(APP_STORE && tab.localId) ? rememberReviewTab(previous, tab) : previous;
  }, []);
  return { account: raw.account, tabs, closed: [] };
}, (session) => JSON.stringify(session && {
  account: session.account,
  hrefs: session.tabs.map((tab) => tab.href),
}));

function revealActiveTab(button: HTMLButtonElement | null) {
  button?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function ReviewTabs({ href, onSelect }: { href: string; onSelect: () => void }) {
  const navigate = useNavigate();
  const auth = useAuth();
  const shortcut = usePrefs((prefs) => prefs.reopenTabShortcut);
  const restore = usePrefs((prefs) => prefs.restoreSession);
  const pendingAccount = reviewAccount(auth.host);
  const account = auth.signedIn && !auth.loading
    ? reviewAccount(auth.host, auth.viewer?.login)
    : null;
  const active = useMemo(() => reviewTabFromHref(href), [href]);
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [newReviewOpen, setNewReviewOpen] = useState(false);

  useEffect(() => {
    if (!account) {
      setSession(null);
      return;
    }
    setSession((current) => resumeReviewSession(
      account, pendingAccount, current, restore ? savedTabs.get() : null,
      APP_STORE && active?.localId ? null : active,
    ));
  }, [account, pendingAccount, active, restore]);

  useEffect(() => {
    if (!restore) {
      savedTabs.set(null);
    } else if (account !== pendingAccount && session?.account === account) {
      savedTabs.set(session);
    }
  }, [account, pendingAccount, restore, session]);

  const open = session?.account === account ? session?.tabs ?? [] : [];
  const watched = usePrefs((prefs) => prefs.watchedRepos);
  const repos = useMemo(() => tabRepositories(open, watched), [open, watched]);
  const folded = useStore(foldedStacks);
  // The PR mirror already persists native stack membership. Its sync pass
  // invalidates ["prs"], so the strip never needs to poll GitHub itself.
  const { data: members } = useQuery({
    queryKey: ["prs", "tab-stacks", account, repos],
    queryFn: async () => (await Promise.all(repos.map(stackMembers))).flat(),
    enabled: !!account && account !== pendingAccount && repos.length > 0 && hasBackend(),
    networkMode: "always",
    staleTime: Infinity,
    retry: false,
  });
  const groups = useMemo(() => groupReviewTabs(open, members ?? []), [open, members]);
  const tabs = useMemo(() => groups.flatMap((group) => group.tabs), [groups]);
  // Restoring the current review preserves its fold. Only moving to another
  // review requests an expansion, even when stack metadata arrives later.
  const activeKey = active?.key;
  const lastReview = useRef(restore ? activeKey : undefined);
  const pendingExpansion = useRef(false);
  useLayoutEffect(() => {
    if (!activeKey || !account || account === pendingAccount) return;
    if (lastReview.current !== activeKey) {
      lastReview.current = activeKey;
      pendingExpansion.current = true;
    }
    if (!pendingExpansion.current) return;
    const group = groups.find((item) => item.tabs.some((tab) => tab.key === activeKey));
    if (!group || group.tabs.length < 2) return;
    pendingExpansion.current = false;
    const id = JSON.stringify([account, group.id]);
    foldedStacks.update((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : previous);
  }, [account, pendingAccount, activeKey, groups]);

  const select = (tab: ReviewTab, replace = false) => {
    onSelect();
    void navigate({ href: tab.href, replace });
  };
  useAgentTabs({ host: auth.host, ready: !!account && session?.account === account, tabs, active: active?.key, select });
  // Keep this scope mounted even after the final tab closes.
  useKeyScope("review-tabs", (event) => {
    if (!session || session.account !== account || chord(event, true) !== shortcut) return;
    if (event.repeat) return true;
    const restored = reopenReview(tabs, session.closed);
    if (!restored) return;
    setSession({ account, tabs: restored.tabs, closed: restored.closed });
    select(restored.tab);
    return true;
  });
  if (!tabs.length) return null;
  const close = (tab: ReviewTab, index: number) => {
    setSession((current) => current && {
      ...current,
      closed: [...current.closed.slice(-19), { tab, index }],
      tabs: current.tabs.filter((item) => item.key !== tab.key),
    });
    if (active?.key !== tab.key) return;
    const next = tabs[index + 1] ?? tabs[index - 1];
    if (next) select(next, true);
    else {
      onSelect();
      if (tab.localId) void navigate({ to: "/local/$id", params: { id: tab.localId }, replace: true });
      else void navigate({ to: "/prs", replace: true });
    }
  };
  const newPullReview = () => {
    setNewReviewOpen(false);
    onSelect();
    void navigate({ to: "/prs" });
  };
  const newBranchReview = () => {
    setNewReviewOpen(false);
    onSelect();
    if (active?.localId) {
      void navigate({ to: "/local/$id/review", params: { id: active.localId }, search: {} });
    } else {
      void navigate({ to: "/local" });
    }
  };

  return (
    <nav aria-label="Open reviews" className="flex h-8 shrink-0 items-center gap-1 border-b border-hair bg-desk px-2">
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto scrollbar-thin">
        {groups.map((group) => {
          const stack = group.tabs.length > 1;
          const id = JSON.stringify([account, group.id]);
          const collapsed = stack && folded.includes(id);
          const current = group.tabs.find((tab) => tab.key === active?.key);
          return (
            <div key={group.id} className={cn("flex shrink-0 items-center gap-1", stack && "rounded-md bg-sink px-1")}>
              {stack ? (
                <button type="button" aria-expanded={!collapsed}
                  ref={collapsed && current ? revealActiveTab : undefined}
                  aria-current={collapsed && current ? "page" : undefined}
                  title={`${collapsed ? "Expand" : "Collapse"} stack ${group.id}`}
                  className={cn("flex h-7 items-center gap-1 rounded px-1 text-[12px] text-ink-2 hover:bg-raise", current && "text-ink", collapsed && current && "bg-raise ring-1 ring-inset ring-ink-3")}
                  onClick={() => foldedStacks.update((previous) => collapsed
                    ? previous.filter((item) => item !== id) : [...previous, id])}
                >
                  <ChevronRight className={cn("size-3.5", !collapsed && "rotate-90")} aria-hidden />
                  <Layers className="size-3.5" aria-hidden />
                  {group.label} · {group.tabs.length}
                  {collapsed && current ? (
                    <span className="ml-1 inline-flex items-center gap-1 rounded bg-ink px-1.5 py-0.5 text-[11px] font-medium text-page">
                      <GitPullRequest className="size-3" aria-hidden />
                      Active {current.label.split(" ").at(-1)}
                    </span>
                  ) : null}
                </button>
              ) : null}
              {!collapsed && group.tabs.map((tab) => {
                const selected = active?.key === tab.key;
                const Icon = tab.localId ? GitBranch : GitPullRequest;
                return (
                  <div key={tab.key} className={cn(
                    "group flex h-7 min-w-20 max-w-72 shrink-0 items-center rounded-md border border-transparent hover:bg-raise",
                    selected && "border-edge bg-raise",
                  )}>
                    <button
                      type="button"
                      ref={selected ? revealActiveTab : undefined}
                      aria-current={selected ? "page" : undefined}
                      title={tab.title}
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-[12px] text-ink-2",
                        selected && "text-ink",
                      )}
                      onClick={() => select(tab)}
                    >
                      <Icon className="size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
                      <span className="truncate">{stack ? tab.label.split(" ").at(-1) : tab.label}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Close review ${tab.label}`}
                      title="Close review"
                      className="mr-1 grid size-5 shrink-0 place-items-center rounded text-ink-3 hover:bg-sink hover:text-ink"
                      onClick={() => close(tab, tabs.indexOf(tab))}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {APP_STORE ? (
        <button
          type="button"
          aria-label="New review"
          title="New review"
          className="grid size-7 shrink-0 place-items-center rounded-md text-ink-2 hover:bg-raise hover:text-ink"
          onClick={newPullReview}
        >
          <Plus className="size-4" aria-hidden="true" />
        </button>
      ) : (
        <Popover open={newReviewOpen} onOpenChange={setNewReviewOpen}>
          <PopoverTrigger
            type="button"
            aria-label="New review"
            title="New review"
            className="grid size-7 shrink-0 place-items-center rounded-md text-ink-2 hover:bg-raise hover:text-ink"
          >
            <Plus className="size-4" aria-hidden="true" />
          </PopoverTrigger>
          <PopoverPopup align="start" className="w-48 [&_[data-slot=popover-viewport]]:p-1">
            <button type="button" onClick={newPullReview} className="flex h-8 w-full items-center gap-2 rounded px-2 text-left text-[12.5px] text-ink-2 hover:bg-raise hover:text-ink">
              <GitPullRequest className="size-3.5" aria-hidden="true" />
              Review a pull request
            </button>
            <button type="button" onClick={newBranchReview} className="flex h-8 w-full items-center gap-2 rounded px-2 text-left text-[12.5px] text-ink-2 hover:bg-raise hover:text-ink">
              <GitBranch className="size-3.5" aria-hidden="true" />
              Review a branch
            </button>
          </PopoverPopup>
        </Popover>
      )}
    </nav>
  );
}
