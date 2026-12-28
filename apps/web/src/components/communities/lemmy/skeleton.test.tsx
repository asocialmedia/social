import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import Loading from "@/app/(main)/communities/lemmy/loading";
import { CommunityPostContentSkeleton } from "@/components/layouts/skeletons/community-page-skeleton";

import { LemmyReaderSkeleton } from "./skeleton";

test("community navigation reserves the feed and sidebar, never showing an unrelated network", () => {
  const route = renderToStaticMarkup(<Loading />);
  const reader = renderToStaticMarkup(<LemmyReaderSkeleton />);
  const native = renderToStaticMarkup(<CommunityPostContentSkeleton />);
  expect(route).toContain(reader);
  expect(reader).toContain('aria-label="Loading community"');
  expect(reader).toContain("<aside");
  expect(reader).toContain("lg:flex xl:w-80");
  for (const html of [reader, native]) {
    expect(html).toContain('aria-label="Loading community posts"');
    expect(html).toContain('aria-label="Loading feed"');
    expect(html).toContain("animate-pulse");
    expect(html).not.toMatch(/animate-spin|Bluesky|Mastodon|<nav/iu);
  }
});

test("discussion loading uses a post with nested Eddies, no duplicate navigation or composer", () => {
  const html = renderToStaticMarkup(<LemmyReaderSkeleton discussion />);
  expect(html).toContain('aria-label="Loading discussion"');
  expect(html).toContain('aria-label="Loading post"');
  expect(html).toContain("group/comment");
  expect(html).toContain("<aside");
  expect(html).not.toMatch(
    /animate-spin|<nav|Loading feed|my-3 flex w-full items-start/iu
  );
});
