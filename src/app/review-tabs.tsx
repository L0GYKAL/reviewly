import { useAgentTabs } from "./use-agent-tabs";
import { useNavigate } from "@tanstack/react-router";
import { GitBranch, GitPullRequest, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { chord, useKeyScope } from "@/app/keys";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/effect/services/Auth";
import { usePrefs } from "@/effect/services/Prefs";
import { persistedStore } from "@/effect/store";
import { APP_STORE } from "@/lib/edition";
import {
  rememberReviewTab, reopenReview, resumeReviewSession, reviewAccount,
  type ReviewSession, type ReviewTab, reviewTabFromHref,
} from "@/lib/review-tabs";
import { cn } from "@/lib/utils";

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

  const tabs = session?.account === account ? session?.tabs ?? [] : [];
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
        {tabs.map((tab, index) => {
          const selected = active?.key === tab.key;
          const Icon = tab.localId ? GitBranch : GitPullRequest;
          return (
            <div key={tab.key} className={cn(
              "group flex h-7 min-w-24 max-w-72 shrink-0 items-center rounded-md border border-transparent hover:bg-raise",
              selected && "border-edge bg-raise",
            )}>
              <button
                type="button"
                aria-current={selected ? "page" : undefined}
                title={tab.title}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-[12px] text-ink-2",
                  selected && "text-ink",
                )}
                onClick={() => select(tab)}
              >
                <Icon className="size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
                <span className="truncate">{tab.label}</span>
              </button>
              <button
                type="button"
                aria-label={`Close review ${tab.label}`}
                title="Close review"
                className="mr-1 grid size-5 shrink-0 place-items-center rounded text-ink-3 hover:bg-sink hover:text-ink"
                onClick={() => close(tab, index)}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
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
