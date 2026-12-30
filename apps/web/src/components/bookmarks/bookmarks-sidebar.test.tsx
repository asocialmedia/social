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
      lemmyBookmarkCount={0}
      hnBookmarkCount={hn}
    />
  );
}

test("bookmark totals include all categories while the strip skips empty segments", () => {
  const html = summary(9, 0, 3);
  expect(html).toContain('title="12"');
  expect(html).toContain("Gusts");
  expect(html).toContain("Lemmy");
  expect(html).toContain("flex:9");
  expect(html).toContain("flex:3");
  expect(html).not.toContain("flex:0");
  expect(summary(0, 0, 0)).not.toContain("segmented-3d");
});

test("the compact Bookmarks sidebar exposes a drawer trigger below desktop width", async () => {
  const { BookmarksDrawer } = await import("./bookmarks-sidebar");
  const html = renderToStaticMarkup(
    <BookmarksDrawer
      host={null}
      activeTab="posts"
      onSelect={mock()}
      gustBookmarkCount={0}
      lemmyBookmarkCount={0}
      hnBookmarkCount={2}
      postBookmarkCount={5}
    />
  );
  expect(html).toContain('aria-label="Bookmark stats and history"');
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain("xl:hidden");
});
