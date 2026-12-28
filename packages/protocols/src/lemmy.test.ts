import { expect, test } from "bun:test";

import { lemmyLink, lemmyMarkdown } from "./lemmy";

test("Lemmy Markdown only creates text and explicit public links", () => {
  expect(lemmyMarkdown("# Rules\n**Hi** [docs](https://example.org)")).toEqual([
    { style: "heading", text: "Rules" },
    { text: "\n" },
    { style: "bold", text: "Hi" },
    { text: " " },
    { text: "docs", href: "https://example.org/" },
  ]);
  const spans = lemmyMarkdown(
    "![tracking](https://example.org/a) [bait](javascript:alert) <script>text</script>"
  );
  expect(spans.some((span) => span.href)).toBe(false);
  expect(spans.map((span) => span.text).join("")).toBe(
    "tracking bait <script>text</script>"
  );
  expect(lemmyMarkdown("*test* ".repeat(5000)).length).toBeLessThanOrEqual(256);
  expect(lemmyMarkdown("x".repeat(50_000))[0]?.text.length).toBe(16_384);
});

test("Lemmy links reject private, ambiguous and credentialed URLs", () => {
  for (const link of [
    "https://127.1/",
    "https://0x7f000001/",
    "https://localhost./",
    "https://host.internal./",
    "file:///etc/passwd",
    "https://[::1]/",
    "https://user@example.org",
    "https://example.org:123",
    "https://example.org\\@localhost",
    "//example.org",
  ]) {
    expect(lemmyLink(link)).toBeNull();
  }
});
