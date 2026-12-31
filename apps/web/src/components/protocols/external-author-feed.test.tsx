import { expect, mock, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("next/image", () => ({
  default: ({ src }: { src: string }) => <span data-art={src} />,
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: { id: "reader" } }),
}));
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings: () => ({ ready: true, scope: "profile-test" }),
}));
mock.module("./bluesky-post-card", () => ({
  BlueskyPostCard: ({ post }: { post: { id: string } }) => (
    <article>{post.id}</article>
  ),
}));
const { ExternalAuthorFeed } = await import("./external-author-feed");

for (const tab of ["posts", "replies", "media"] as const) {
  test(`Bluesky profile ${tab} separates consecutive cards`, () => {
    const client = new QueryClient();
    client.setQueryData(
      ["bluesky-author-feed", "author", tab, "reader", "profile-test"],
      {
        pageParams: [null],
        pages: [{ cursor: null, items: [{ id: "first" }, { id: "second" }] }],
      }
    );
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ExternalAuthorFeed actor="author" tab={tab} />
      </QueryClientProvider>
    );
    expect(html).toMatch(
      /<article>first<\/article>.*data-orientation="horizontal".*<article>second<\/article>/
    );
    expect(html.match(/data-orientation="horizontal"/g)).toHaveLength(1);
    client.clear();
  });
}

test.each([null, "older"])(
  "an empty Media tab automatically continues until the last page (%s)",
  (cursor) => {
    const actor = "https://mastodon.social/users/team";
    const client = new QueryClient();
    try {
      client.setQueryData(
        ["bluesky-author-feed", actor, "media", "reader", "profile-test"],
        { pageParams: [null], pages: [{ cursor, items: [] }] }
      );
      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <ExternalAuthorFeed actor={actor} tab="media" />
        </QueryClientProvider>
      );
      if (cursor) {
        expect(html).toContain("data-feed-sentinel");
        expect(html).not.toContain("nomedia.png");
        expect(html).not.toContain("Check older");
      } else {
        expect(html).toContain("nomedia.png");
        expect(html).toContain("No media to show");
      }
      expect(html).not.toContain("<button");
      expect(html).not.toContain("Load more posts");
      expect(html).not.toContain("No posts to show here.");
    } finally {
      client.clear();
    }
  }
);

test("an empty failed continuation shows just the error mascot and a single retry", () => {
  const client = new QueryClient();
  const actor = "https://mastodon.social/users/team";
  const queryKey = [
    "bluesky-author-feed",
    actor,
    "media",
    "reader",
    "profile-test",
  ];
  try {
    client.setQueryData(queryKey, {
      pageParams: [null],
      pages: [{ cursor: "older", items: [] }],
    });
    client
      .getQueryCache()
      .find({ queryKey })
      ?.setState({
        status: "error",
        error: new Error("read failed"),
        fetchMeta: { fetchMore: { direction: "forward" } },
      });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ExternalAuthorFeed actor={actor} tab="media" />
      </QueryClientProvider>
    );
    expect(html).toContain("error.png");
    expect(html.match(/<button/g) ?? []).toHaveLength(1);
    expect(html).toContain("Try again");
    expect(html).not.toContain("nomedia.png");
    expect(html).not.toContain("Load more");
  } finally {
    client.clear();
  }
});
