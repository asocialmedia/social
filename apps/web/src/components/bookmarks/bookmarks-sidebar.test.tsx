import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/components/layouts/navigation/search-field", () => ({
  default: () => null,
}));
mock.module("@/components/posts/views/post-history-card", () => ({
  default: () => null,
}));

const { default: BookmarksSidebar } = await import("./bookmarks-sidebar");

function summary(posts: number, gusts: number, hn: number) {
  return renderToStaticMarkup(
    <BookmarksSidebar
      postBookmarkCount={posts}
      gustBookmarkCount={gusts}
      hnBookmarkCount={hn}
    />
  );
}

test("bookmark totals include all three categories while the strip skips empty segments", () => {
  const html = summary(9, 0, 3);
  expect(html).toContain('title="12"');
  expect(html).toContain("Gusts");
  expect(html).toContain("flex:9");
  expect(html).toContain("flex:3");
  expect(html).not.toContain("flex:0");
  expect(summary(0, 0, 0)).not.toContain("segmented-3d");
});
