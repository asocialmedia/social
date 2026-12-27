import { expect, test } from "bun:test";

import {
  externalFeedbackSchema,
  externalPostSchema,
  mastodonPostSchema,
  mastodonThreadSchema,
  mixFeedItems,
  readDiscoveryPage,
} from "@asm/protocols/discovery";

import { mastodonUrl, mastodonOperation } from "../reader/mastodon-read";
import { mastodonCandidates } from "./mastodon-inventory";
import { createMastodonResource, publicDescendants } from "./mastodon-resource";
import {
  normalizeMastodonAccount,
  normalizeMastodonStatus,
} from "./mastodon-status";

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
    { local_only: true },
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
    const enabled = opts.mixed && opts.federated && !("content" in opts);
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

test("only public descendants with a verified chain reach the read-only upstream thread", () => {
  const root = normalizeMastodonStatus(status, observedAt);
  if (!root) {
    throw new Error("missing fixture");
  }
  const reply = (id: string, parent: string) => ({
    ...status,
    id,
    uri: `${status.account.uri}/statuses/${id}`,
    url: `${status.account.url}/${id}`,
    in_reply_to_id: parent,
    in_reply_to_account_id: status.account.id,
  });
  const rows = publicDescendants(
    {
      descendants: [
        reply("125", "124"),
        reply("124", "123"),
        { ...reply("126", "123"), visibility: "private" },
        reply("127", "126"),
        { ...reply("128", "123"), in_reply_to_account_id: "9" },
        reply("124", "123"),
      ],
    },
    root,
    "mastodon.social"
  );
  expect(rows.map((row) => [row.id, row.replyTo])).toEqual([
    [reply("124", "123").uri, root.id],
    [reply("125", "124").uri, reply("124", "123").uri],
  ]);
});

test("an opaque /ap/users actor retains the full address and scoped numeric identity in a public reply", () => {
  const account = {
    ...status.account,
    uri: `https://mastodon.social/ap/users/${status.account.id}`,
  };
  const row = { ...status, account, uri: `${account.uri}/statuses/123` };
  const root = normalizeMastodonStatus(row, observedAt);
  expect(root?.author.handle).toBe("team@mastodon.social");
  expect(
    normalizeMastodonStatus(
      { ...row, account: { ...account, id: "42" } },
      observedAt
    )
  ).toBeNull();
  if (!root) {
    throw new Error("invalid fixture");
  }
  const reply = {
    ...row,
    id: "124",
    uri: `${account.uri}/statuses/124`,
    url: `${account.url}/124`,
    in_reply_to_id: "123",
    in_reply_to_account_id: account.id,
  };
  expect(
    publicDescendants({ descendants: [reply] }, root, "mastodon.social")
  ).toMatchObject([{ replyTo: root.id, id: reply.uri }]);
});

test("only the actor's own approved image paths can become private profile image routes", () => {
  const avatar =
    "https://files.mastodon.social/accounts/avatars/001/002/003/original/image.png";
  const banner = avatar.replace("/avatars/", "/headers/");
  const account = {
    ...status.account,
    avatar_static: avatar,
    header_static: banner,
  };
  const profile = normalizeMastodonAccount(account, "mastodon.social");
  expect(profile?.images).toEqual({ avatar, banner });
  expect(profile?.author.avatarUrl).toBe(
    `/api/protocols/mastodon/image?kind=avatar&actor=${encodeURIComponent(account.uri)}`
  );
  expect(profile?.author.bannerUrl).toContain("kind=banner");
  expect(
    normalizeMastodonStatus({ ...status, account }, observedAt)?.author
      .avatarUrl
  ).toBe(profile?.author.avatarUrl);
  for (const invalid of [
    avatar.replace(".social/", ".online/"),
    banner,
    `${avatar}?proxy`,
    avatar.replace("files.", "evil."),
    avatar.replace("image.png", "file.svg"),
  ]) {
    expect(
      normalizeMastodonAccount(
        { ...account, avatar_static: invalid },
        "mastodon.social"
      )?.author.avatarUrl
    ).toBeUndefined();
  }
});

test.each([
  "valid",
  "timeout",
  "unlisted",
  "withdrawn",
  "local_only",
  "wrongParent",
  "blockedCopy",
])(
  "a remote thread preserves receiving IDs and rechecks both endpoints: %s",
  async (mode) => {
    const remote = JSON.parse(
      JSON.stringify(status).replaceAll("mastodon.social", "mastodon.de")
    );
    const original = {
      ...remote,
      content: "edited at origin",
      in_reply_to_id: "456",
      in_reply_to_account_id: "888",
      visibility: mode === "unlisted" ? "unlisted" : "public",
      local_only: mode === "local_only",
    };
    const copy = {
      ...remote,
      id: "77",
      account: {
        ...remote.account,
        id: "222",
        acct: "team@mastodon.de",
        limited: mode === "blockedCopy",
      },
      in_reply_to_id: status.id,
      in_reply_to_account_id: status.account.id,
    };
    const parent = {
      ...status,
      id: "456",
      account: { ...status.account, id: "888" },
      uri:
        mode === "wrongParent"
          ? "https://mastodon.social/users/team/statuses/7"
          : status.uri,
    };
    const local = {
      ...status,
      id: "78",
      uri: status.uri.replace("/123", "/78"),
      url: status.url.replace("/123", "/78"),
      in_reply_to_id: status.id,
      in_reply_to_account_id: status.account.id,
    };
    let remoteReads = 0;
    const resource = createMastodonResource(
      {
        eval: (script) =>
          Promise.resolve(
            String(script).startsWith("return redis.call") ? 0 : 1
          ),
      },
      (url) => {
        if (url.endsWith("/context")) {
          return Promise.resolve(
            Response.json({ descendants: [copy, local, copy] })
          );
        }
        if (new URL(url).hostname === "mastodon.social") {
          return Promise.resolve(Response.json(status));
        }
        remoteReads += 1;
        if (mode === "timeout") {
          return Promise.reject(new DOMException("Deadline", "TimeoutError"));
        }
        if (mode === "withdrawn") {
          return Promise.resolve(new Response(null, { status: 410 }));
        }
        return Promise.resolve(
          Response.json(url.endsWith("/456") ? parent : original)
        );
      }
    );
    const result = await resource(
      new Request(
        `http://localhost/?kind=thread&uri=${encodeURIComponent(status.uri)}`
      )
    );
    if (result instanceof Response) {
      throw new TypeError("missing thread");
    }
    expect(result.items.map((p) => p.id)).toContain(local.uri);
    expect(result.items.length).toBe(mode === "valid" ? 2 : 1);
    if (mode === "valid") {
      expect(result.items[0]).toMatchObject({
        id: original.uri,
        replyTo: status.uri,
        text: "edited at origin",
        reading: {
          instance: "mastodon.social",
          statusId: "77",
          accountId: "222",
        },
      });
      expect(remoteReads).toBe(2);
    }
    if (mode === "blockedCopy") {
      expect(remoteReads).toBe(0);
    }
    if (mode === "timeout") {
      expect(result).toMatchObject({ partial: true });
    }
  }
);

test("an unsupported remote row is isolated without accepting a malformed root", () => {
  const post = normalizeMastodonStatus(status, observedAt);
  if (!post) {
    throw new TypeError("missing post");
  }
  const unknown = {
    ...post,
    id: "https://unapproved.example/users/unknown/statuses/1",
  };
  const reply = {
    ...post,
    id: post.id.replace("/123", "/124"),
    url: post.url.replace("/123", "/124"),
    reading: { ...post.reading, statusId: "124" },
    replyTo: post.id,
  };
  const thread = mastodonThreadSchema.parse({ post, items: [unknown, reply] });
  expect(thread.partial).toBe(true);
  expect(thread.items.map((p) => p.id)).toEqual([reply.id]);
  expect(
    mastodonThreadSchema.safeParse({ post: unknown, items: [reply] }).success
  ).toBe(false);
});

test("media reads require reviewed operations, a local photo and the exact status revision", () => {
  const url = mastodonUrl("mastodon.social", {
    kind: "posts",
    id: "123",
    onlyMedia: true,
  });
  expect(mastodonOperation(new URL(url))).toBe("posts");
  expect(url).toContain("only_media=true");
  expect(mastodonOperation(new URL(`${url  }&only_media=true`))).toBeUndefined();
  const image = {
    type: "image",
    id: "111222333",
    url: "https://files.mastodon.social/media_attachments/files/111/222/333/original/abc.jpeg",
    description: "Photo description",
    meta: { original: { width: 800, height: 600 } },
  };
  const raw = { ...status, content: "", media_attachments: [image] };
  expect(normalizeMastodonStatus(raw, observedAt)).toBeNull();
  const read = (patch: Record<string, unknown>) =>
    normalizeMastodonStatus(
      { ...raw, ...patch },
      observedAt,
      "mastodon.social",
      "detail"
    );
  const post = read({});
  expect(post?.media[0]).toMatchObject({
    type: "image",
    alt: image.description,
    width: 800,
    height: 600,
  });
  expect(post?.media[0]?.url).toContain(
    "/api/protocols/mastodon/attachment?uri="
  );
  expect(JSON.stringify(post)).not.toContain("files.mastodon.social");
  expect(
    mastodonPostSchema.safeParse({
      ...post,
      revision: new Date().toISOString(),
    }).success
  ).toBe(false);
  expect(
    mastodonPostSchema.safeParse({
      ...post,
      media: [{ ...post?.media[0], url: image.url }],
    }).success
  ).toBe(false);
  for (const patch of [
    { id: "1" },
    { type: "video" },
    { remote_url: image.url },
    { url: image.url.replace("files.", "cdn.") },
    { url: image.url.replace(".social/", ".online/") },
  ]) {
    expect(read({ media_attachments: [{ ...image, ...patch }] })).toBeNull();
  }
  for (const patch of [
    { sensitive: true },
    { visibility: "direct" },
    { spoiler_text: "CW" },
    { local_only: true },
    { content: "<img src=x>" },
  ]) {
    expect(read(patch)).toBeNull();
  }
});
