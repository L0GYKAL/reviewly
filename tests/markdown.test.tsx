import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../src/features/pr/markdown";

describe("Markdown", () => {
  test("renders fenced code in PR descriptions without enabling diagram previews", () => {
    const source = "```mermaid\nflowchart TD\n  A --> B\n```";

    const html = renderToStaticMarkup(<Markdown>{source}</Markdown>);

    expect(html).toContain('<pre><code class="language-mermaid">');
    expect(html).toContain("A --&gt; B");
  });
});

describe("rendered Markdown review", () => {
  const patch = "@@ -1,5 +1,5 @@\n # Title\n \n-**Old** paragraph\n+**New** paragraph\n \n Unchanged";
  const current = "# Title\n\n**New** paragraph\n\nUnchanged\n";

  test("renders previous and current blocks in place without duplicating unchanged text", () => {
    const html = renderToStaticMarkup(<Markdown reviewPatch={patch}>{current}</Markdown>);
    expect(html).toContain('data-change="removed"');
    expect(html).toContain('data-change="added"');
    expect(html).toContain("<strong>Old</strong>");
    expect(html).toContain("<strong>New</strong>");
    expect(html.match(/Unchanged/g)).toHaveLength(1);
    expect(html.indexOf("Old")).toBeLessThan(html.indexOf("New"));
  });

  test("rejects a stale or incomplete patch instead of presenting an invalid comparison", () => {
    const html = renderToStaticMarkup(<Markdown reviewPatch={patch}>{current.replace("New", "Old")}</Markdown>);
    expect(html).toContain("Refresh");
    expect(html).not.toContain('data-change="added"');
  });

  test("handles an emptied document and sanitizes the removed content", () => {
    const html = renderToStaticMarkup(<Markdown reviewPatch={"@@ -1,2 +0,0 @@\n-## Former\n-<script>bad()</script>"}>{""}</Markdown>);
    expect(html).toContain("Former");
    expect(html).not.toContain("bad()");
    expect(html).toContain('data-change="removed"');
  });
});

test("multiple hunks keep unchanged blocks and render both versions of a GFM table", () => {
  const patch = "@@ -1 +1 @@\n-# Old\n+# New\n@@ -7 +7 @@\n-| Alice |\n+| Bob |";
  const source = "# New\r\n\r\nKeep me\r\n\r\n| Who |\r\n| --- |\r\n| Bob |\r\n";
  const html = renderToStaticMarkup(<Markdown reviewPatch={patch}>{source}</Markdown>);
  expect(html.match(/Keep me/g)).toHaveLength(1);
  expect(html.match(/<table/g)).toHaveLength(2);
  expect(html).toContain("<td>Alice</td>");
  expect(html).toContain("<td>Bob</td>");
});

test("a new document has no previous blocks and an incomplete hunk is rejected", () => {
  const added = renderToStaticMarkup(<Markdown reviewPatch={"@@ -0,0 +1 @@\n+## New"}>## New</Markdown>);
  expect(added).toContain('data-change="added"');
  expect(added).not.toContain('data-change="removed"');
  const partial = renderToStaticMarkup(<Markdown reviewPatch={"@@ -1 +1,2 @@\n-Old\n+New"}>New</Markdown>);
  expect(partial).toContain("Refresh");
});
