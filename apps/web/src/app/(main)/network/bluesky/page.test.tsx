import { expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

const source: ExternalPost | null = null;
mock.module("@/lib/seo/public-bluesky-post", () => ({
  getPublicBlueskyPost: () => Promise.resolve(source),
}));
mock.module("@/components/protocols/external-post-page", () => ({
  ExternalPostPage: () => null,
}));
const { generateMetadata, default: Page } = await import("./page");

test("a missing public preview does not index an empty source or remove the discussion reader", async () => {
  const metadata = await generateMetadata({
    searchParams: Promise.resolve({
      uri: "at://did:plc:example/app.bsky.feed.post/123",
    }),
  });
  expect(metadata.robots).toEqual({ follow: true, index: false });
  expect(metadata.title).toBe("Bluesky post and discussion");
});

test("fallback metadata is not indexable and the reader still rejects an invalid post address", async () => {
  const props = {
    searchParams: Promise.resolve({ uri: "https://untrusted.test" }),
  };
  expect(await generateMetadata(props)).toMatchObject({
    robots: { index: false },
  });
  const page = Page(props);
  const reader = page.props.children;
  await expect(reader.type(reader.props)).rejects.toThrow(
    "NEXT_HTTP_ERROR_FALLBACK;404"
  );
});
