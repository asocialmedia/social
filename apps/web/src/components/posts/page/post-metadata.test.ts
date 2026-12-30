import { expect, mock, test } from "bun:test";

import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const cacheTag = mock((_tag: string) => {});
let visibility = "PUBLIC";
const readPost = mock(() =>
  Promise.resolve({
    id: "12345678",
    content: "A public preview",
    community: { slug: "test" },
    user: { username: "author" },
    createdAt: new Date(),
    _count: { comments: 0 },
    viewCount: 1,
    tags: [],
    attachments: [{ id: "media", type: "VIDEO" }],
  })
);
mock.module("next/cache", () => ({ cacheLife: () => {}, cacheTag }));
mock.module("next/server", () => ({ connection: () => Promise.resolve() }));
mock.module("@asm/db", () => ({
  canViewCommunity: () => Promise.resolve(true),
  getCommunityBySlug: () => Promise.resolve({ type: visibility }),
  getPostDataQuery: () => ({ where: () => ({ first: readPost }) }),
  communityVisibilityWhere: () => () => {},
  mapPostData: (value: unknown) => value,
  prisma: { orm: {} },
}));
mock.module("@/app/(main)/posts/[postId]/client-post", () => ({
  default: ({ children }: { children?: ReactNode }) =>
    createElement("main", null, children),
}));
mock.module("@/app/(main)/posts/[postId]/media/[index]/media-page", () => ({
  default: () => null,
}));
mock.module("@/lib/auth/session", () => ({ getSessionFromApi: () => null }));
mock.module("@/hooks/users/use-user-data", () => ({ getUserData: () => null }));
mock.module("@/lib/posts/reader-content-policy", () => ({
  postContentReadable: () => true,
  postsForReader: (posts: unknown[]) => posts,
}));
mock.module("@/components/media/watch-video-player", () => ({
  WatchVideoPlayer: () => null,
}));
const { generateMetadata: videoMetadata } =
  await import("@/app/(watch)/watch/[postId]/[mediaId]/page");
const { generatePostMetadata, PostRoute } = await import("./post-route");
const { generatePostMediaMetadata } = await import("./post-media-route");

test("video links stay in the post's no-script fallback instead of adding a layout column", async () => {
  const html = renderToStaticMarkup(
    await PostRoute({
      params: {
        communitySlug: "test",
        postId: "12345678",
        slug: "a-public-preview",
      },
    })
  );
  expect(html).toContain('<main><noscript><nav aria-label="Watch videos"');
  expect(html).toContain('href="/watch/12345678/media"');
  expect(html).toEndWith("</nav></noscript></main>");
});

test("community settings expire both visibility and content for post and media previews", async () => {
  const params = { communitySlug: "test", postId: "12345678" };
  const previews = [
    () => generatePostMetadata({ ...params, slug: "a-public-preview" }),
    () =>
      generatePostMediaMetadata({
        params: { ...params, index: "0" },
        searchParams: { mediaId: "media" },
      }),
  ];
  const publicPreviews = await Promise.all(
    previews.map((preview) => preview())
  );
  for (const metadata of publicPreviews) {
    expect(metadata.description).toContain("A public preview");
  }
  expect(cacheTag.mock.calls).toEqual(
    Array.from({ length: 4 }, () => ["og-post-card"])
  );

  cacheTag.mockClear();
  const video = await videoMetadata({
    params: Promise.resolve({ postId: params.postId, mediaId: "media" }),
  });
  expect(video.description).toContain("A public preview");
  expect(video.openGraph?.images).toEqual([
    expect.stringContaining("/api/media/media?thumb=1"),
    expect.objectContaining({ url: "/og/watch.jpg" }),
  ]);
  expect(cacheTag).toHaveBeenCalledWith("og-post-card");

  visibility = "PRIVATE";
  readPost.mockClear();
  const privatePreviews = await Promise.all(
    previews.map((preview) => preview())
  );
  for (const metadata of privatePreviews) {
    expect(metadata).toEqual({
      title: "Private community",
      robots: { follow: false, index: false },
    });
  }
  expect(readPost).not.toHaveBeenCalled();
});
