import type { ReviewTab } from "./review-tabs";

export interface StackMember {
  readonly key: string;
  readonly repo: string;
  readonly stack: number;
  readonly position: number;
}

export interface ReviewTabGroup {
  readonly id: string;
  readonly label?: string;
  readonly tabs: ReviewTab[];
}

/** Keep unrelated tabs in place. GitHub's stack position, not PR number or
 * opening order, determines the order within a stack. */
export function groupReviewTabs(tabs: readonly ReviewTab[], members: readonly StackMember[]) {
  const links = new Map(members.map((member) => [member.key, member]));
  const groups = new Map<string, ReviewTabGroup>();
  for (const tab of tabs) {
    const link = links.get(tab.key);
    const id = link ? link.repo.toLowerCase() + "#" + link.stack : tab.key;
    const existing = groups.get(id);
    if (existing) existing.tabs.push(tab);
    else groups.set(id, { id, label: link && link.repo.split("/")[1] + " #" + link.stack, tabs: [tab] });
  }
  for (const group of groups.values()) {
    if (group.tabs.length > 1) {
      group.tabs.sort((a, b) => links.get(a.key)!.position - links.get(b.key)!.position);
    }
  }
  return [...groups.values()];
}

/** Canonicalize case for the local mirror, including tabs opened by agents. */
export function tabRepositories(tabs: readonly ReviewTab[], watched: readonly string[]) {
  const repos = new Set<string>();
  for (const tab of tabs) {
    const slug = /^\/pr\/([^/]+\/[^/]+)\/\d+$/.exec(tab.key)?.[1];
    if (slug) repos.add(watched.find((repo) => repo.toLowerCase() === slug) ?? tab.label.split(" #")[0]);
  }
  return [...repos].sort();
}
