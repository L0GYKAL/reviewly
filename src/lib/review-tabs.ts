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
