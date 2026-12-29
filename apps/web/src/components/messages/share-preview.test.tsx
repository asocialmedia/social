import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/components/layouts/user/user-avatar", () => ({
  default: () => null,
}));
mock.module("@/components/protocols/mastodon-icon", () => ({
  ExternalSourceIcon: () => null,
}));
const { SharePreview } = await import("./share-preview");

test("a link preview shows the host and excerpt without the full tracking URL", () => {
  const html = renderToStaticMarkup(
    <SharePreview
      url="https://www.publisher.test/story?q=1"
      preview={"News\n  today"}
      thumbnail="/posts/example/opengraph-image"
    />
  );
  expect(html).toContain("publisher.test");
  expect(html).toContain("News today");
  expect(html).not.toContain("/story?q=1");
  expect(html).not.toContain("<img");
});

test("a post preview gives the author priority over the link", () => {
  const html = renderToStaticMarkup(
    <SharePreview
      url="https://example.org/posts/123"
      preview="Hello"
      author={{ name: "Ada", handle: "ada", network: "ASM" }}
    />
  );
  expect(html).toContain("@ada");
  expect(html).toContain("ASM");
  expect(html).not.toContain("example.org");
});
