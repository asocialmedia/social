import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { BlueskyUnavailable } from "./bluesky-unavailable";

test("a failed source read offers a labelled retry and disables it during a retry", () => {
  const html = renderToStaticMarkup(
    <BlueskyUnavailable onRetry={() => {}} retrying />
  );
  expect(html).toContain("Bluesky post unavailable");
  expect(html).toContain("Retry loading Bluesky post");
  expect(html).toContain("disabled");
  expect(html).toContain("<svg");
  expect(html).not.toContain("removed");
});

test("a missing parent links to the discussion without a retry loop", () => {
  const uri = "at://did:plc:example/app.bsky.feed.post/key";
  const html = renderToStaticMarkup(<BlueskyUnavailable uri={uri} />);
  expect(html).toContain(encodeURIComponent(uri));
  expect(html).toContain("removed or made private");
  expect(html).not.toContain("Retry");
});
