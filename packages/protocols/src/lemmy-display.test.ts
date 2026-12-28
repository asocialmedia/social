import { expect, test } from "bun:test";

import { lemmyReplyTree, splitLemmySidebar } from "./lemmy-display";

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
