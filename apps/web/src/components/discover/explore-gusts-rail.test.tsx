import { expect, test, mock } from "bun:test";

import {
  externalProfilePath,
  mastodonAttachmentPath,
} from "@asm/protocols/discovery";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { post as externalPost } from "@/lib/protocols/following-feed-fixtures";

mock.module("@/components/layouts/user/user-avatar", () => ({
  default: () => null,
}));
mock.module("@/components/layouts/user/user-badge", () => ({
  default: () => null,
}));
mock.module("@/components/recommendations/recommendation-tracker", () => ({
  RecommendationTracker: ({
    children,
    networkSource,
  }: {
    children: ReactNode;
    networkSource: string;
  }) => <div data-provider={networkSource}>{children}</div>,
}));
const { ExploreGustsRail } = await import("./explore-gusts-rail");
test("Trending Gusts shows portrait placeholders until discovery settles", () => {
  const loading = renderToStaticMarkup(<ExploreGustsRail gusts={[]} loading />);
  expect(loading).toContain('aria-busy="true"');
  expect(loading.match(/animate-pulse/g)).toHaveLength(6);
  expect(renderToStaticMarkup(<ExploreGustsRail gusts={[]} />)).toBe("");
});

test("Mastodon Gusts keep their source, internal link and approved poster", () => {
  const id = "https://mastodon.social/users/reader/statuses/42";
  const revision = "2026-12-28T00:00:00.000Z";
  const url = mastodonAttachmentPath(id, revision, 0);
  const sample = externalPost("did:plc:example", 1);
  const html = renderToStaticMarkup(
    <ExploreGustsRail
      gusts={[]}
      external={[
        {
          ...sample,
          id,
          revision,
          source: "mastodon",
          author: {
            ...sample.author,
            source: "mastodon",
            handle: "reader@mastodon.social",
            id: "https://mastodon.social/users/reader",
          },
          media: [
            { type: "video", url, alt: "Fixture", width: 360, height: 640 },
          ],
        },
      ]}
    />
  );
  expect(html).toContain('data-provider="mastodon"');
  expect(html).toContain('data-gust-source="mastodon"');
  expect(html).toContain('aria-label="Mastodon"');
  expect(html).toContain(`/gusts?id=${encodeURIComponent(id)}`);
  expect(html).toContain("poster=1");
  expect(html).not.toContain("Bluesky");
});

test("Bluesky uses the portrait Gust layout in both the rail and grid", async () => {
  const { ExploreGustTile } = await import("./explore-gust-tile");
  const post = externalPost("did:plc:alice", 2);
  post.author.displayName = "Alice";
  post.author.handle = "alice.bsky.social";
  post.upstreamCounts.likes = 47;
  post.upstreamCounts.replies = 13;
  post.media = [
    { type: "image", url: "https://example.com/other.jpg", alt: "Other" },
    {
      type: "video",
      url: "https://example.com/video.mp4",
      thumbnailUrl: "https://example.com/sky.jpg",
      alt: "Sky",
    },
  ];
  const rail = renderToStaticMarkup(
    <ExploreGustsRail gusts={[]} external={[post]} />
  );
  const grid = renderToStaticMarkup(
    <ExploreGustTile
      entry={{ source: "bluesky", post }}
      grid
      likeAction={<button type="button">Like on Bluesky</button>}
    />
  );
  for (const html of [rail, grid]) {
    expect(html).toContain('data-gust-source="bluesky"');
    expect(html).toContain("aspect-9/16");
    expect(html).toContain("sky.jpg");
    expect(html).toContain("Open Bluesky Gust by Alice");
    expect(html).toContain("@alice.bsky.social");
    expect(html).toContain(`/gusts?id=${encodeURIComponent(post.id)}`);
    expect(html).toContain(">13</span>");
  }
  expect(rail).toContain("line-clamp-1");
  expect(rail).not.toContain("lucide-play");
  expect(rail).toContain(">47</span>");
  expect(grid).toContain("line-clamp-2");
  expect(grid).toContain(externalProfilePath(post.author.id));
  expect(grid).toContain("Like on Bluesky");
});
