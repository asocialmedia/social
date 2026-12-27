import { expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  defaultNetworkPreferences,
  networkPreferenceScope,
} from "@asm/protocols/discovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { externalPostView } from "@/lib/posts/presentation";

import HomeFeed from "./home-feed";

const networkScope = networkPreferenceScope({
  preferences: defaultNetworkPreferences(),
  revision: 0,
});

mock.module("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: () => null, replace: () => null }),
  useSearchParams: () => new URLSearchParams(),
}));

const source: ExternalPost = {
  author: {
    displayName: "Author",
    handle: "author.bsky.social",
    id: "did:plc:author",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/did:plc:author",
  },
  createdAt: "2026-10-16T10:00:00.000Z",
  id: "at://did:plc:author/app.bsky.feed.post/example",
  indexedAt: "2026-10-16T10:00:00.000Z",
  labels: [],
  languages: ["en"],
  media: [],
  revision: "revision",
  segments: [{ text: "Native content remains visible" }],
  source: "bluesky",
  text: "Native content remains visible",
  upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  url: "https://bsky.app/profile/did:plc:author/post/example",
};

test("a cold mixed feed keeps a full-height skeleton after an empty asocialmedia response", () => {
  const client = new QueryClient();
  client.setQueryData(
    ["post-feed", "latest", "guest", networkScope, "en", "focused"],
    {
      pageParams: [null],
      pages: [{ nextCursor: null, posts: [] }],
    }
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HomeFeed variant="latest" />
    </QueryClientProvider>
  );
  expect(html).toContain('aria-label="Loading feed"');
  expect(html).toContain("min-h-dvh");
  expect(html).not.toContain("No Fleets yet.");
  client.clear();
});

test("ready asocialmedia posts render while Bluesky is still loading", () => {
  const client = new QueryClient();
  const native = {
    ...externalPostView(source),
    external: undefined,
    id: "native-post",
  };
  client.setQueryData(
    ["post-feed", "latest", "guest", networkScope, "en", "focused"],
    {
      pageParams: [null],
      pages: [{ nextCursor: null, posts: [native] }],
    }
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HomeFeed variant="latest" />
    </QueryClientProvider>
  );
  expect(html).toContain('aria-label="Loading Bluesky posts"');
  expect(html).not.toContain('aria-label="Loading feed"');
  expect(html).toContain("Native content remains visible");
  expect(html).toContain('data-post-id="native-post"');
  expect(html).not.toContain("caught up");
  client.clear();
});

test("an empty mixed feed shows skeletons while a deferred source recovers", () => {
  const client = new QueryClient();
  client.setQueryData(
    ["post-feed", "latest", "guest", networkScope, "en", "focused"],
    {
      pageParams: [null],
      pages: [{ nextCursor: null, posts: [] }],
    }
  );
  client.setQueryData(
    [
      "bluesky-discovery",
      "latest",
      "guest",
      "en",
      networkScope,
      "all",
      "progressive-v9",
      "home",
      "mixed",
    ],
    {
      pageParams: [{ cursor: null, level: 0, pages: 0, topicPage: 0 }],
      pages: [
        {
          cursor: null,
          items: [],
          sourceStatus: {
            reason: "upstream_unavailable",
            retryAt: Date.now() + 3000,
          },
        },
      ],
    }
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HomeFeed variant="latest" />
    </QueryClientProvider>
  );
  expect(html).toContain('aria-label="Loading feed"');
  expect(html).not.toContain("Bluesky is temporarily unavailable");
  client.clear();
});

test("completion appears only after both mixed-feed sources finish", () => {
  const client = new QueryClient();
  client.setQueryData(
    ["post-feed", "latest", "guest", networkScope, "en", "focused"],
    {
      pageParams: [null],
      pages: [
        {
          nextCursor: null,
          posts: [
            {
              ...externalPostView(source),
              external: undefined,
              id: "native-post",
            },
          ],
        },
      ],
    }
  );
  client.setQueryData(
    [
      "bluesky-discovery",
      "latest",
      "guest",
      "en",
      networkScope,
      "all",
      "progressive-v9",
      "home",
      "mixed",
    ],
    {
      pageParams: [{ cursor: null, level: 0, pages: 0, topicPage: 0 }],
      pages: [{ cursor: null, items: [] }],
    }
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HomeFeed variant="latest" />
    </QueryClientProvider>
  );
  expect(html).toContain("caught up");
  expect(html).not.toContain('aria-label="Loading feed"');
  client.clear();
});

test("a deferred mixed feed renders older ASM content without a source banner", () => {
  const client = new QueryClient();
  const native = {
    ...externalPostView(source),
    createdAt: new Date("2026-01-01"),
    external: undefined,
    id: "older-native",
  };
  client.setQueryData(
    ["post-feed", "latest", "guest", networkScope, "en", "focused"],
    { pageParams: [null], pages: [{ nextCursor: null, posts: [] }] }
  );
  client.setQueryData(["home-asm-archive", "latest", "guest", networkScope], {
    pageParams: [null],
    pages: [{ nextCursor: null, posts: [native] }],
  });
  client.setQueryData(
    [
      "bluesky-discovery",
      "latest",
      "guest",
      "en",
      networkScope,
      "all",
      "progressive-v9",
      "home",
      "mixed",
    ],
    {
      pageParams: [{ cursor: null, level: 0, pages: 0, topicPage: 0 }],
      pages: [
        {
          cursor: null,
          items: [],
          sourceStatus: {
            reason: "upstream_unavailable",
            retryAt: Date.now() + 3000,
          },
        },
      ],
    }
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HomeFeed variant="latest" />
    </QueryClientProvider>
  );
  expect(html).toContain('data-post-id="older-native"');
  expect(html).not.toContain("Bluesky is temporarily unavailable");
  client.clear();
});

test("Trending never renders a restored chronological outage archive", () => {
  const client = new QueryClient();
  const native = {
    ...externalPostView(source),
    external: undefined,
    id: "chronological-backfill",
    _count: { bookmarks: 10, comments: 5, vote: 20, responses: 0 },
  };
  client.setQueryData(["home-asm-archive", "trending", "guest", networkScope], {
    pageParams: [null],
    pages: [{ nextCursor: null, posts: [native] }],
  });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HomeFeed variant="trending" />
    </QueryClientProvider>
  );
  expect(html).not.toContain('data-post-id="chronological-backfill"');
  client.clear();
});
