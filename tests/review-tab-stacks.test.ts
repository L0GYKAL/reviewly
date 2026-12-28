import { expect, test } from "bun:test";
import { reviewTabFromHref } from "../src/lib/review-tabs";
import { groupReviewTabs, tabRepositories } from "../src/lib/review-tab-stacks";

const pr = (n: number, repo = "acme/api") => reviewTabFromHref(`/pr/${repo}/${n}`)!;

test("native stacks gather open tabs in GitHub order without closing or inserting PRs", () => {
  const tabs = [pr(3), pr(9), pr(7), pr(2), pr(3, "other/api")];
  const groups = groupReviewTabs(tabs, [
    { key: tabs[0].key, repo: "acme/api", stack: 21, position: 4 },
    { key: tabs[2].key, repo: "acme/api", stack: 21, position: 2 },
    { key: tabs[3].key, repo: "acme/api", stack: 21, position: 3 },
    { key: tabs[4].key, repo: "other/api", stack: 21, position: 1 },
  ]);
  expect(groups.map(group => group.tabs)).toEqual([[pr(7), pr(2), pr(3)], [pr(9)], [pr(3, "other/api")]]);
  expect(groups[0].label).toBe("api #21");
  expect(groupReviewTabs(tabs, []).flatMap(group => group.tabs)).toEqual(tabs);
});

test("only PR tabs use the local mirror, respecting watched repository case", () => {
  const commit = reviewTabFromHref("/pr/acme/docs/42/commit/" + "a".repeat(40))!;
  expect(tabRepositories([pr(3), pr(42, "Acme/API"), commit], ["Acme/API"])).toEqual(["Acme/API"]);
});
