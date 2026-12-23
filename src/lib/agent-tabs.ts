import { toLocalId } from "./local-id";
import { isCommitSha, reviewTabFromHref, type ReviewTab } from "./review-tabs";

type Request = Record<string, unknown>;

// Build only known review routes. Never navigate an arbitrary URL from IPC.
export function agentTab(request: Request, host: string, tabs: readonly ReviewTab[]) {
  const { op, repo, path, sha, number, head, base } = request;
  if (op === "focus") return tabs.find((tab) => tab.key === request.key);
  if (op === "pr") {
    if (typeof repo !== "string" || !/^[\w-]+\/[\w.-]+$/.test(repo) ||
      [".", ".."].includes(repo.split("/")[1]) || !Number.isSafeInteger(number) || Number(number) < 1 ||
      (request.host != null && request.host !== host.toLowerCase())) return null;
    if (sha != null && (typeof sha !== "string" || !isCommitSha(sha))) return null;
    return reviewTabFromHref(`/pr/${repo}/${number}${sha ? "/commit/" + String(sha).toLowerCase() : ""}`);
  }
  if (typeof path !== "string" || !path.startsWith("/") || /[\x00-\x1f]/.test(path)) return null;
  const local = "/local/" + toLocalId(path);
  if (op === "commit" && typeof sha === "string" && isCommitSha(sha)) {
    return reviewTabFromHref(local + "/commit/" + sha.toLowerCase());
  }
  if (op !== "branch" || typeof head !== "string" || typeof base !== "string") return null;
  return reviewTabFromHref(local + "/review?" + new URLSearchParams({ head, base }));
}
