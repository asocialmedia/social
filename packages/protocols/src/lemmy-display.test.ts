import { expect, test } from "bun:test";

import {
  lemmyActiveCategory,
  lemmyDiscoverySections,
  lemmyPageNumbers,
  lemmyReplyTree,
  lemmyTopComments,
  splitLemmySidebar,
} from "./lemmy-display";

test("keeps unrelated prose and later sections separate from numbered rules", () => {
  expect(
    splitLemmySidebar(
      "Tech news\r\n---\r\n## Our Rules\n---\n1. Be kind\n1. No ads\n   - Not even your own\n\n## Bots\nApproved"
    )
  ).toEqual({
    about: "Tech news\n## Bots\nApproved",
    rules: ["Be kind", "No ads\n   - Not even your own"],
  });
});

test("splits Lemmy spoiler rules without losing their explanations", () => {
  expect(
    splitLemmySidebar(
      "## **Rules: (interactive)**\n::: spoiler 1) Be nice\n___\nRespect others\n:::\n::: spoiler 2. No spam\n:::"
    )
  ).toEqual({
    about: "",
    rules: ["Be nice\nRespect others", "No spam"],
  });
  expect(
    splitLemmySidebar("**Community Rules**\n- First\n- Second").rules
  ).toEqual(["First", "Second"]);
});

test("a mention or empty rules heading never invents community policy", () => {
  for (const about of [
    "Read our rules.",
    "Rules: see the host",
    "# Rules\n## Links\nHelp",
  ]) {
    expect(splitLemmySidebar(about)).toEqual({ about, rules: [] });
  }
});

test("limits rendered rule rows without discarding text or moving overflow to About", () => {
  const list = Array.from(
    { length: 43 },
    (_, index) => `- Rule ${index + 1}`
  ).join("\n");
  const { rules, about } = splitLemmySidebar(`Rules\n${list}\n## More\nLinks`);
  expect(rules).toHaveLength(40);
  expect(rules.at(-1)).toContain("Rule 43");
  expect(about).toBe("## More\nLinks");
});

const comment = (depth: number, index: number) => ({
  id: String(index),
  depth,
  body: "Test",
  author: "@artist@example.org",
  published: "2026-01-01",
  score: 1,
});

test("Eddie reply branches preserve upstream order and bind only to existing parents", () => {
  const rows = [2, 0, 1, 2, 1, 0, 2, 1].map(comment);
  const roots = lemmyReplyTree(rows);
  expect(roots.map((node) => node.comment.id)).toEqual(["1", "5"]);
  expect(roots[0]?.replies.map((node) => node.comment.id)).toEqual(["2", "4"]);
  expect(roots[0]?.replies[0]?.replies[0]?.comment.id).toBe("3");
  expect(roots[1]?.replies.map((node) => node.comment.id)).toEqual(["7"]);
  expect(
    lemmyReplyTree(Array.from({ length: 60 }, (_, index) => comment(0, index)))
  ).toHaveLength(50);
});

test("directory shelves rank independent upstream counts and leave the original grid alone", () => {
  const community = {
    handle: "!test@lemmy.world",
    title: "Test",
    icon: null,
    banner: null,
    description: "",
    category: "gaming",
    nsfw: false,
    posts: 10,
    ref: "abc",
  };
  const popular = {
    ...community,
    id: "https://example.org/c/a",
    subscribers: 90,
    activeMonthly: 4,
  };
  const active = {
    ...community,
    id: "https://example.org/c/b",
    subscribers: 20,
    activeMonthly: 16,
  };
  const empty = {
    ...community,
    id: "https://example.org/c/c",
    subscribers: 0,
    activeMonthly: 0,
  };
  const grid = [active, empty, popular, { ...active }];
  expect(
    lemmyActiveCategory(grid, [{ key: "gaming", label: "Gaming" }])
  ).toEqual({
    key: "gaming",
    label: "Gaming",
    count: 30,
  });
  expect(lemmyDiscoverySections(grid)).toEqual({
    popular: [popular, active],
    active: [active, popular],
  });
  expect(grid[0]).toBe(active);
  expect(
    lemmyDiscoverySections(
      Array.from({ length: 20 }, (_, i) => ({ ...popular, id: String(i) }))
    ).active
  ).toHaveLength(12);
});

test("numbered navigation shows a sliding window limited to known cursors", () => {
  expect(lemmyPageNumbers(1, 2)).toEqual([1, 2]);
  expect(lemmyPageNumbers(3, 9)).toEqual([1, 2, 3, 4, 5]);
  expect(lemmyPageNumbers(6, 9)).toEqual([4, 5, 6, 7, 8]);
  expect(lemmyPageNumbers(9, 9)).toEqual([5, 6, 7, 8, 9]);
});

test("previews rank two top-level comments without promoting replies or passing through media", () => {
  const comments = [
    { ...comment(0, 1), score: -1 },
    { ...comment(1, 2), score: 200 },
    {
      ...comment(0, 3),
      score: 6,
      body: "**Good** [link](https://example.org)\n![alt](https://tracker.org/x)",
    },
    { ...comment(0, 4), score: 8, body: "🧡".repeat(250) },
    { ...comment(0, 5), score: 99, body: "  " },
  ];
  const sample = lemmyTopComments(comments);
  expect(sample.map((row) => row.id)).toEqual(["4", "3"]);
  expect(sample[0]?.body).toBe(`${"🧡".repeat(239)}…`);
  expect(sample[1]?.body).toBe("Good link alt");
  expect(lemmyTopComments([comment(1, 10)])).toEqual([]);
  expect(comments[0]?.id).toBe("1");
});
