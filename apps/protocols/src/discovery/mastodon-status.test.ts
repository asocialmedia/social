import { expect, test } from "bun:test";

import {
  externalFeedbackSchema,
  externalPostSchema,
  mastodonPostSchema,
  mixFeedItems,
  readDiscoveryPage,
} from "@asm/protocols/discovery";

import { mastodonCandidates } from "./mastodon-inventory";
import { normalizeMastodonStatus } from "./mastodon-status";

const observedAt = Date.now();
const status = {
  account: {
    id: "9007199254740993",
    username: "team",
    acct: "team",
    display_name: "Team",
    uri: "https://mastodon.social/users/team",
    url: "https://mastodon.social/@team",
    discoverable: true,
    indexable: true,
    bot: false,
    group: false,
    locked: false,
  },
  id: "123",
  url: "https://mastodon.social/@team/123",
  uri: "https://mastodon.social/users/team/statuses/123",
  content:
    '<p>Building &amp; debugging</p><p><a href="https://example.org">#software</a></p>',
  visibility: "public",
  language: "en",
  sensitive: false,
  spoiler_text: "",
  media_attachments: [],
  tags: [{ name: "software" }],
  in_reply_to_id: null,
  in_reply_to_account_id: null,
  quote: null,
  poll: null,
  reblog: null,
  created_at: new Date(observedAt - 10_000).toISOString(),
  edited_at: null,
  favourites_count: 7,
  quotes_count: 1,
  replies_count: 5,
  reblogs_count: 2,
};
test("canonical local public text carries engagement and cannot be handled as a Bluesky action", () => {
  const post = normalizeMastodonStatus(status, observedAt);
  expect(post?.text).toBe("Building & debugging\n#software");
  expect(post?.upstreamCounts).toEqual({
    likes: 7,
    quotes: 1,
    replies: 5,
    reposts: 2,
  });
  expect(post?.segments).toEqual([{ text: "Building & debugging\n#software" }]);
  expect(externalPostSchema.safeParse(post).success).toBe(false);
  expect(
    mastodonPostSchema.safeParse({ ...post, url: "https://example.org" })
      .success
  ).toBe(false);
  const feedback = {
    scope: "post",
    authorId: status.account.uri,
    postId: status.uri,
  };
  expect(externalFeedbackSchema.safeParse(feedback).success).toBe(true);
  expect(
    externalFeedbackSchema.safeParse({
      ...feedback,
      authorId: "https://mastodon.social/users/other",
    }).success
  ).toBe(false);
});
test("private, sensitive, non-indexable and nonlocal statuses never enter the inventory", () => {
  for (const patch of [
    { sensitive: true },
    { visibility: "unlisted" },
    { visibility: "direct" },
    { spoiler_text: "warning" },
    { media_attachments: [{}] },
    { content: "<img src=x>Unsafe" },
    { poll: {} },
    { quote: {} },
    { reblog: {} },
    { in_reply_to_id: "1" },
    { uri: "https://example.org/users/team/statuses/123" },
    { url: "https://mastodon.social.evil.example/@team/123" },
    ...[
      { bot: true },
      { moved: { id: "88" } },
      { id: 42 },
      { suspended: true },
      { limited: true },
      { locked: true },
      { discoverable: false },
      { indexable: false },
      { acct: "team@elsewhere.org" },
    ].map((account) => ({ account: { ...status.account, ...account } })),
  ]) {
    expect(
      normalizeMastodonStatus({ ...status, ...patch }, observedAt)
    ).toBeNull();
  }
});
test("an unavailable hashtag cannot prevent discovery and untrusted tags cannot alter the request", async () => {
  const urls: string[] = [];
  const result = await mastodonCandidates(
    new AbortController().signal,
    (url, options) => {
      urls.push(url);
      expect(options.redirect).toBe("error");
      if (url.includes("trends/tags")) {
        return Promise.resolve(
          Response.json([
            { name: "../private" },
            { name: "alpha" },
            { name: "beta" },
          ])
        );
      }
      if (url.includes("tag/alpha")) {
        return Promise.resolve(new Response(null, { status: 429 }));
      }
      return Promise.resolve(Response.json([status]));
    }
  );
  expect(result.items).toHaveLength(1);
  expect(result.failed).toBe(1);
  expect(result.backoff).toBe(300_000);
  expect(urls).toHaveLength(4);
  expect(
    urls.every(
      (url) =>
        url.startsWith("https://mastodon.social/api/v1/") &&
        !url.includes("private")
    )
  ).toBe(true);
});
test("the existing discovery client opts in only for mixed text feeds and never replays a cached supplement into Bluesky-only", async () => {
  const post = normalizeMastodonStatus(status, observedAt);
  if (!post) {
    throw new Error("missing fixture");
  }
  for (const opts of [
    { mixed: true, federated: true },
    { mixed: false, federated: true },
    { mixed: true, federated: false },
    { mixed: true, federated: true, following: true },
    { mixed: true, federated: true, content: "video" as const },
  ]) {
    const enabled =
      opts.mixed &&
      opts.federated &&
      !("following" in opts) &&
      !("content" in opts);
    // oxlint-disable-next-line no-await-in-loop -- test each request separately
    const page = await readDiscoveryPage({
      ...opts,
      mode: "latest",
      cursor: null,
      signal: new AbortController().signal,
      fetch: (url) => {
        expect(url.includes("federated=1")).toBe(enabled);
        return Promise.resolve(
          Response.json({
            cursor: null,
            items: enabled ? [post] : [],
            partial: false,
          })
        );
      },
    });
    expect(page.items.length).toBe(Number(enabled));
  }
  expect(
    mixFeedItems([], [post], {
      source: "bluesky",
      latest: false,
      createdAt: () => "",
      id: () => "",
    })
  ).toEqual([]);
});

test("sparse full trend pages trigger bounded refill and overlapping pages cannot duplicate an author", async () => {
  const paths: string[] = [];
  const result = await mastodonCandidates(
    new AbortController().signal,
    (url) => {
      paths.push(url);
      if (url.includes("trends/tags")) {
        return Promise.resolve(Response.json([]));
      }
      return Promise.resolve(
        Response.json(Array.from({ length: 40 }, () => status))
      );
    }
  );
  expect(paths.filter((path) => path.includes("offset="))).toHaveLength(2);
  expect(result.items).toHaveLength(1);
  expect(result.failed).toBe(0);
});

test("mixed rows preserve provider identity and stable order without changing AT-only reads", () => {
  const first = normalizeMastodonStatus(status, observedAt);
  const second = normalizeMastodonStatus(
    JSON.parse(
      JSON.stringify(status).replaceAll("mastodon.social", "mastodon.online")
    ),
    observedAt,
    "mastodon.online"
  );
  if (!first || !second) {
    throw new Error("missing public status");
  }
  expect(second.reading).toEqual({
    instance: "mastodon.online",
    accountId: "9007199254740993",
    statusId: "123",
  });
  expect(
    mastodonPostSchema.safeParse({
      ...first,
      author: { ...first.author, id: "invalid" },
    }).success
  ).toBe(false);
  const rows = mixFeedItems([], [first, second, first], {
    source: "all",
    latest: false,
    createdAt: () => "",
    id: () => "",
  });
  expect(rows.map((row) => row.kind)).toEqual(["mastodon", "mastodon"]);
  expect(rows.map((row) => row.id)).toEqual([
    `mastodon:${first.id}`,
    `mastodon:${second.id}`,
  ]);
});
