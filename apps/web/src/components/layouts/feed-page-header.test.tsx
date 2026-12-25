import { expect, mock, test } from "bun:test";

import { Bookmark } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";

import { BlueskyIcon } from "@/components/protocols/bluesky-icon";

mock.module("@/hooks/use-go-back", () => ({ useGoBack: () => () => {} }));
mock.module("@/components/search/spotlight-provider", () => ({
  useSpotlight: () => ({ openSpotlight: () => {} }),
}));
const { FeedPageHeader } = await import("./feed-page-header");

test("Bluesky follows and Bookmarks share both header controls", () => {
  for (const header of [
    <FeedPageHeader
      key="following"
      icon={<BlueskyIcon tooltip={false} />}
      title="Bluesky follows"
    />,
    <FeedPageHeader key="bookmarks" icon={Bookmark} title="Bookmarks" />,
  ]) {
    const html = renderToStaticMarkup(header);
    expect(html).toContain('aria-label="Back"');
    expect(html).toContain('aria-label="Search asocialmedia"');
    expect(html).toContain(header.props.title);
    expect(html.match(/<svg/g)).toHaveLength(3);
  }
});
