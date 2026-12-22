import { fromLocalId } from "./local-id";

export interface ReviewTab {
  readonly key: string;
  readonly href: string;
  readonly label: string;
  readonly title: string;
  readonly localId?: string;
}

export const isCommitSha = (value: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);

/** Review routes are tabs once they identify a PR, commit, or complete comparison. */
export function reviewTabFromHref(value: unknown): ReviewTab | null {
  if (typeof value !== "string") return null;
  const [path, query] = value.split("#", 1)[0].split("?", 2);
  const localCommit = /^\/local\/([\w-]+)\/commit\/([a-f0-9]+)\/?$/i.exec(path);
  if (localCommit && isCommitSha(localCommit[2])) {
    const [, localId, sha] = localCommit;
    const repository = fromLocalId(localId);
    return {
      key: JSON.stringify(["local-commit", localId, sha.toLowerCase()]),
      href: value,
      label: `${repository.split(/[\\/]/).at(-1)} · ${sha.slice(0, 7)}`,
      title: `${sha} · ${repository}`,
      localId,
    };
  }
  const pullCommit = /^\/pr\/([\w.-]+)\/([\w.-]+)\/([1-9]\d*)\/commit\/([a-f0-9]+)\/?$/i.exec(path);
  if (pullCommit && isCommitSha(pullCommit[4])) {
    const [, owner, repo, number, sha] = pullCommit;
    const label = `${repo} #${number} · ${sha.slice(0, 7)}`;
    return {
      key: path.replace(/\/$/, "").toLowerCase(),
      href: value,
      label,
      title: `${owner}/${repo} #${number} · ${sha}`,
    };
  }
  const branch = /^\/local\/([\w-]+)\/review\/?$/.exec(path);
  if (branch) {
    const params = new URLSearchParams(query);
    const head = params.get("head");
    const base = params.get("base");
    const branchRef = (ref: string | null): ref is string =>
      !!ref && /^refs\/(heads|remotes)\/.+/.test(ref);
    if (!branchRef(head) || !branchRef(base) || head === base) return null;
    const display = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, "");
    const label = `${display(head)} → ${display(base)}`;
    return {
      key: JSON.stringify([branch[1], head, base]),
      href: value,
      label,
      title: `${label} · ${fromLocalId(branch[1])}`,
      localId: branch[1],
    };
  }
  const pull = /^\/pr\/([\w.-]+)\/([\w.-]+)\/([1-9]\d*)\/?$/.exec(path);
  if (!pull) return null;
  const label = `${pull[1]}/${pull[2]} #${pull[3]}`;
  return { key: pull[0].replace(/\/$/, "").toLowerCase(), href: value, label, title: label };
}

export function rememberReviewTab(tabs: ReadonlyArray<ReviewTab>, next: ReviewTab): ReadonlyArray<ReviewTab> {
  const existing = tabs.find((tab) => tab.key === next.key);
  if (!existing) return [...tabs, next];
  if (existing.href === next.href) return tabs;
  return tabs.map((tab) => tab === existing ? next : tab);
}

export interface ClosedReview {
  readonly tab: ReviewTab;
  readonly index: number;
}

export function reopenReview(tabs: readonly ReviewTab[], closed: readonly ClosedReview[]) {
  for (let i = closed.length - 1; i >= 0; i--) {
    const { tab, index } = closed[i];
    if (tabs.some((open) => open.key === tab.key)) continue;
    const next = [...tabs];
    next.splice(index, 0, tab);
    return { tab, tabs: next, closed: closed.slice(0, i) };
  }
  return null;
}

export interface ReviewSession {
  readonly account: string;
  readonly closed: readonly ClosedReview[];
  readonly tabs: readonly ReviewTab[];
}

// An offline launch can have credentials but no verified login yet. Keep that
// window's tabs in memory until GitHub confirms which saved session to use.
export function reviewAccount(host: string, login?: string) {
  return JSON.stringify([host.toLowerCase(), login?.toLowerCase() || null]);
}

export function resumeReviewSession(
  account: string,
  pendingAccount: string,
  current: ReviewSession | null,
  saved: ReviewSession | null,
  active: ReviewTab | null,
): ReviewSession {
  const same = current?.account === account;
  let tabs = same ? current.tabs : saved?.account === account ? saved.tabs : [];
  const reconnect = !same && current?.account === pendingAccount;
  const closed = same || reconnect ? current.closed : [];
  if (reconnect) {
    // Preserve tabs opened during the outage and respect deliberate closes.
    const removed = new Set(closed.map(({ tab }) => tab.key));
    tabs = tabs.filter((tab) => !removed.has(tab.key));
    for (const tab of current.tabs) tabs = rememberReviewTab(tabs, tab);
  }
  if (active) tabs = rememberReviewTab(tabs, active);
  if (same && tabs === current.tabs) return current;
  return { account, tabs, closed: closed.filter(({ tab }) => tab.key !== active?.key) };
}
