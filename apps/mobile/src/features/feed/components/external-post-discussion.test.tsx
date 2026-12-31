import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { ExternalDiscussionProps } from "./external-discussion";

let offline = false;
const read = mock((_uri: string, _enabled: boolean) => ({
  comments: [],
  hasMore: false,
  loadingMore: false,
  status: "loading",
}));
mock.module("@/lib/network/connectivity", () => ({
  useConnectivity: (select: (state: { offline: boolean }) => boolean) =>
    select({ offline }),
}));
mock.module("../state/use-external-discussion", () => ({
  useExternalDiscussion: read,
}));
mock.module("./external-discussion", () => ({
  ExternalDiscussion: ({ uri, status, variant }: ExternalDiscussionProps) => (
    <section data-uri={uri} data-layout={variant}>
      {status}
    </section>
  ),
}));
mock.module("./post-read-notice", () => ({
  PostReadNotice: ({ title }: { title: string }) => <span>{title}</span>,
}));

const { ExternalPostDiscussion } = await import("./external-post-discussion");
const post = { id: "at://did:plc:author/app.bsky.feed.post/example" };

test("inline Eddies load the external URI in the feed layout and keep Gusts in their sheet", () => {
  offline = false;
  for (const variant of ["feed", "reels"] as const) {
    const html = renderToStaticMarkup(
      <ExternalPostDiscussion post={post} variant={variant} />
    );
    expect(read).toHaveBeenLastCalledWith(post.id, true);
    expect(html).toContain(`data-uri="${post.id}"`);
    expect(html).toContain(`data-layout="${variant}"`);
    expect(html).toContain("loading");
  }
});

test("an offline expansion pauses the discussion request and explains why", () => {
  offline = true;
  const html = renderToStaticMarkup(
    <ExternalPostDiscussion post={post} variant="feed" />
  );
  expect(read).toHaveBeenLastCalledWith(post.id, false);
  expect(html).toContain("Discussion unavailable offline");
  expect(html).not.toContain("loading");
});
