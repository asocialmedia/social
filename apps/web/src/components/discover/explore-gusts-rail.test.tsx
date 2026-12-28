import { expect, test, mock } from "bun:test";

import { mastodonAttachmentPath } from "@asm/protocols/discovery";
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
  expect(html).toContain('aria-label="Mastodon"');
  expect(html).toContain(`/gusts?id=${encodeURIComponent(id)}`);
  expect(html).toContain("poster=1");
  expect(html).not.toContain("Bluesky");
});
