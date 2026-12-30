import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

const ready = {
  items: [{ id: "ready", createdAt: "2026-01-01T00:00:00Z" }],
  loading: false,
  hasMore: true,
};
let native = ready;
let remote = { status: "loading", pages: [] };

mock.module("react-native", () => ({
  StyleSheet: { hairlineWidth: 1 },
  View: "section",
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/features/network/lib/network-api", () => ({
  networkRequest: mock(),
}));
mock.module("@/features/network/state/use-network-settings", () => ({
  useNetworkSettings: () => ({ ready: true, settings: {} }),
}));
mock.module("@/features/network/state/use-protocol-pages", () => ({
  useProtocolPages: () => native,
}));
mock.module("@/features/post/components/related-posts-header", () => ({
  RelatedPostsHeader: () => <h2>View more content</h2>,
}));
mock.module("@/components/feedback/page-boundary", () => ({
  PageBoundary: () => <span data-pagination="automatic" />,
}));
mock.module("../state/feed-source-store", () => ({
  useExternalExclusions: () => new Set(),
}));
mock.module("../state/use-bluesky-feed", () => ({
  useBlueskyFeed: () => remote,
}));
mock.module("./bluesky-post-card", () => ({ BlueskyPostCard: () => null }));
mock.module("./feed-skeleton", () => ({ FeedSkeleton: () => <p>Loading</p> }));
mock.module("./managed-post-card", () => ({
  ManagedPostCard: ({ post }: { post: { id: string } }) => <p>{post.id}</p>,
}));
mock.module("./post-read-notice", () => ({
  PostReadNotice: () => <p>Retry</p>,
}));

const { ExternalRelatedFeed } = await import("./external-related-feed");
function render(visible = true) {
  return renderToStaticMarkup(
    <ExternalRelatedFeed
      excludeUri="https://example.org/users/example/statuses/1"
      visible={visible}
    />
  );
}
test("a pending original hides preloaded recommendations", () => {
  native = ready;
  expect(render(false)).toBe("");
});
test("a slow or failed external source never hides ready rows or their pagination", () => {
  native = ready;
  for (const status of ["loading", "error"]) {
    remote = { status, pages: [] };
    const html = render();
    expect(html).toContain("View more content");
    expect(html).toContain("ready");
    expect(html).toContain('data-pagination="automatic"');
    expect(html).not.toContain("Load more");
    expect(html).not.toContain("Loading");
    expect(html.includes("Retry")).toBe(status === "error");
  }
});
test("an empty first page reserves space until a source returns", () => {
  native = { items: [], loading: true, hasMore: false };
  remote = { status: "loading", pages: [] };
  expect(render()).toContain("Loading");
});
