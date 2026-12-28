import { expect, test } from "bun:test";

import {
  defineSourceAdapter,
  externalCard,
  externalMediaProxy,
  hackerNewsCard,
} from "./contracts";
import type { ExternalPost, SourceAdapter } from "./contracts";
import { mastodonAttachmentPath } from "./mastodon";
import { consumeSourceBudget } from "./source-budget";

test("the exported contract exposes only the operations installed on a read-only adapter", async () => {
  const adapter: SourceAdapter<string, number> = defineSourceAdapter({
    source: "read-only",
    discover: (count: number) =>
      Promise.resolve({
        items: Array.from({ length: count }, (_, i) => String(i)),
        cursor: null,
      }),
    lookup: (id: string) => Promise.resolve(id),
    card: (record: string) => record,
  });
  expect(adapter.capabilities).toEqual({
    discovery: true,
    lookup: true,
    mediaProxy: false,
    oauth: false,
    thread: false,
    write: false,
  });
  const context = { signal: new AbortController().signal };
  const page = await adapter.discover(2, context);
  expect(page.items.map(adapter.card)).toEqual(["0", "1"]);
  expect(await adapter.lookup("1", context)).toEqual("1");
});

const id = "https://mastodon.social/users/alice/statuses/42";
const revision = "2026-10-17T00:00:00.000Z";
const attachment = mastodonAttachmentPath(id, revision, 0);
const post: ExternalPost = {
  id,
  author: {
    displayName: "Alice",
    handle: "alice@mastodon.social",
    id: "https://mastodon.social/users/alice",
    labels: [],
    source: "mastodon",
    upstreamCounts: {},
    url: "https://mastodon.social/@alice",
  },
  source: "mastodon",
  revision,
  text: "Hello",
  createdAt: revision,
  indexedAt: revision,
  labels: [],
  languages: [],
  segments: [],
  media: [{ type: "image", url: attachment, alt: "" }],
  upstreamCounts: { likes: 0, replies: 0, quotes: 0, reposts: 0 },
  url: "https://mastodon.social/@alice/42",
};

test("external cards reject cross-source records and proxy only attached media", () => {
  expect(externalCard("mastodon", post)).toBe(post);
  expect(() => externalCard("bluesky", post)).toThrow(
    "Mismatched external source"
  );
  expect(externalMediaProxy(post, 0)).toBe(attachment);
  expect(externalMediaProxy(post, 1)).toBeNull();
  expect(externalMediaProxy({ ...post, revision: "other" }, 0)).toBeNull();
  expect(
    externalMediaProxy(
      { ...post, media: [{ type: "image", url: "https://cdn.test", alt: "" }] },
      0
    )
  ).toBeNull();
  const uri = "at://did:plc:alice/app.bsky.feed.post/1";
  const path = externalMediaProxy({ ...post, source: "bluesky", id: uri }, 0);
  expect(path).toBe(
    `/api/media/download/bluesky?uri=${encodeURIComponent(uri)}&index=0`
  );
});

test("web and native Hacker News cards agree, with malformed links falling back to the discussion", () => {
  const fields = { by: "author", score: 10, id: 4, title: "News", time: 123 };
  const card = hackerNewsCard({ ...fields, comments: 2, url: null });
  expect(card).toEqual(hackerNewsCard({ ...fields, descendants: 2 }));
  expect(card.url).toBe("https://news.ycombinator.com/item?id=4");
  for (const url of [
    "data:text/plain,no",
    "https://",
    "https://user:pass@example.com",
  ]) {
    expect(hackerNewsCard({ ...fields, comments: 2, url })).toEqual(card);
  }
  expect(
    hackerNewsCard({ ...fields, comments: 2, url: "https://example.com" }).url
  ).toBe("https://example.com");
});

test("source budgets validate the configuration and fail closed on malformed store results", async () => {
  const store = { eval: () => Promise.resolve(null) };
  await expect(
    consumeSourceBudget(store, "test", { limit: 0, burst: 1 })
  ).rejects.toThrow("Invalid source budget");
  await expect(
    consumeSourceBudget(store, "test", { limit: 30, burst: 1 })
  ).rejects.toThrow("Invalid source budget response");
});
