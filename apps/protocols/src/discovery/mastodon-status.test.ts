import { expect, test } from "bun:test";

import {
  defaultNetworkPreferences,
  externalNetworkPostRecommended,
  externalFeedbackSchema,
  externalPostSchema,
  mastodonPostSchema,
  mastodonThreadSchema,
  mixFeedItems,
  readDiscoveryPage,
} from "@asm/protocols/discovery";

import { mastodonUrl, mastodonOperation } from "../reader/mastodon-read";
import { mastodonFixture as status } from "./mastodon-fixture";
import { mastodonCandidates, verificationWindow } from "./mastodon-inventory";
import { createMastodonResource, publicDescendants } from "./mastodon-resource";
import {
  normalizeMastodonAccount,
  normalizeMastodonStatus,
} from "./mastodon-status";

const observedAt = Date.now();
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
test("a throttled hashtag stops further reads and untrusted tags cannot alter the request", async () => {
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
      if (url.includes("/timelines/tag/") && urls.length === 3) {
        return Promise.resolve(new Response(null, { status: 429 }));
      }
      return Promise.resolve(Response.json([status]));
    },
    "mastodon.social",
    undefined,
    false,
    [],
    undefined,
    { local: ["subject"], global: ["first", "second"] }
  );
  expect(result.items).toHaveLength(0);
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
test("the discovery client declares Mastodon support for mixed feeds and Gusts and never replays a cached supplement into Bluesky-only", async () => {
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
    const enabled = opts.mixed && opts.federated;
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

test("a busy origin reads at most two timelines at once and drops queued refills on a pause", async () => {
  const paths: string[] = [];
  let active = 0;
  let peak = 0;
  const result = await mastodonCandidates(
    new AbortController().signal,
    async (url) => {
      paths.push(url);
      active += 1;
      peak = Math.max(peak, active);
      await Bun.sleep(1);
      active -= 1;
      if (url.includes("trends/tags")) {
        return Response.json([{ name: "software" }, { name: "music" }]);
      }
      if (url.includes("timelines/tag/")) {
        return new Response(null, {
          status: 429,
          headers: { "retry-after": "300" },
        });
      }
      return Response.json(Array.from({ length: 40 }, () => status));
    },
    "mastodon.social",
    undefined,
    false,
    [],
    undefined,
    { local: ["subject"], global: ["first", "second"] }
  );
  expect(peak).toBe(2);
  expect(paths.some((path) => path.includes("offset="))).toBe(false);
  expect(result.backoff).toBe(300_000);
});

test("sparse full trend pages trigger bounded refill and overlapping pages cannot duplicate an author", async () => {
  const paths: string[] = [];
  const result = await mastodonCandidates(
    new AbortController().signal,
    (url) => {
      paths.push(url);
      if (url.includes("/statuses?id")) {
        return Promise.resolve(Response.json([status]));
      }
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

const publicReply = (id: string, parent: string) => ({
  ...status,
  id,
  uri: `${status.account.uri}/statuses/${id}`,
  url: `${status.account.url}/${id}`,
  in_reply_to_id: parent,
  in_reply_to_account_id: status.account.id,
});

test("only public descendants with a verified chain reach the read-only upstream thread", () => {
  const root = normalizeMastodonStatus(status, observedAt);
  if (!root) {
    throw new Error("missing fixture");
  }
  const rows = publicDescendants(
    {
      descendants: [
        publicReply("125", "124"),
        publicReply("124", "123"),
        { ...publicReply("126", "123"), visibility: "private" },
        publicReply("127", "126"),
        { ...publicReply("128", "123"), in_reply_to_account_id: "9" },
        publicReply("124", "123"),
      ],
    },
    root,
    "mastodon.social"
  );
  expect(rows.map((row) => [row.id, row.replyTo])).toEqual([
    [publicReply("124", "123").uri, root.id],
    [publicReply("125", "124").uri, publicReply("124", "123").uri],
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
        eval: (script, keys) =>
          Promise.resolve(
            script.includes("local snapshots")
              ? Array.from({ length: keys / 5 }).fill(1)
              : Number(!script.startsWith("return redis.call"))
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
  expect(mastodonOperation(new URL(`${url}&only_media=true`))).toBeUndefined();
  const image = {
    type: "image",
    id: "111222333",
    url: "https://files.mastodon.social/media_attachments/files/111/222/333/original/abc.jpeg",
    description: "Photo description",
    meta: { original: { width: 800, height: 600 } },
  };
  const raw = { ...status, content: "", media_attachments: [image] };
  expect(normalizeMastodonStatus(raw, observedAt)?.media[0]?.type).toBe(
    "image"
  );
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

test.each(["edited", "private", "missing", "throttled", "suspended", "stale"])(
  "refresh rechecks the original before publication when %s",
  async (mode) => {
    const now = Date.now();
    const candidate = {
      ...status,
      created_at: new Date(now - 20_000).toISOString(),
      edited_at: new Date(now - 4000).toISOString(),
    };
    const result = await mastodonCandidates(
      new AbortController().signal,
      (url) => {
        if (url.includes("/statuses?id")) {
          if (mode === "throttled") {
            return Promise.resolve(
              new Response(null, {
                status: 429,
                headers: { "retry-after": "300" },
              })
            );
          }
          const row = {
            ...candidate,
            visibility: mode === "private" ? "private" : "public",
            account: { ...status.account, suspended: mode === "suspended" },
            content: "updated",
            edited_at: new Date(
              now - (mode === "stale" ? 8000 : 1000)
            ).toISOString(),
          };
          return Promise.resolve(
            Response.json(mode === "missing" ? [] : [row])
          );
        }
        return Promise.resolve(
          Response.json(url.includes("/trends/tags") ? [] : [candidate])
        );
      }
    );
    expect(result.items.map((post) => post.text)).toEqual(
      mode === "edited" ? ["updated"] : []
    );
    expect(result.backoff).toBe(mode === "throttled" ? 300_000 : 0);
  }
);

function normalizeLinkedStatus(body: string) {
  return normalizeMastodonStatus(
    { ...status, content: `<p>${body}</p>` },
    observedAt
  );
}

test("a mixed feed keeps linked stock commentary without Array.prototype.toReversed", async () => {
  const text = "In stock now for $74.21";
  const linked = normalizeLinkedStatus(
    `${text}. Is the paint any better? <a href="https://example.org/products/figure">Details</a>`
  );
  const tag = normalizeMastodonStatus(
    {
      ...status,
      id: "124",
      uri: `${status.account.uri}/statuses/124`,
      url: `${status.account.url}/124`,
      content: `<p>${text} <a href="https://mastodon.social/tags/figures">Figures</a></p>`,
    },
    observedAt
  );
  if (!linked || !tag) {
    throw new Error("Missing linked Mastodon fixture");
  }
  const method = Object.getOwnPropertyDescriptor(Array.prototype, "toReversed");
  try {
    expect(Reflect.deleteProperty(Array.prototype, "toReversed")).toBe(true);
    const page = await readDiscoveryPage({
      cursor: null,
      mode: "latest",
      mixed: true,
      federated: true,
      signal: new AbortController().signal,
      fetch: () =>
        Promise.resolve(
          Response.json({
            cursor: null,
            items: [tag, linked],
            partial: false,
          })
        ),
    });
    expect(page.items.map((item) => item.id)).toEqual([tag.id, linked.id]);
  } finally {
    if (method) {
      Reflect.defineProperty(Array.prototype, "toReversed", method);
    }
  }
});

test("priced Mastodon stock alerts use labeled destinations without treating every link as a sale", () => {
  const details = '<a href="https://example.org/products/figure">Details</a>';
  const alert = "In Stock Now — Figure $74.21";
  const discussion = '<a href="https://reddit.com/r/figures">Discussion</a>';
  expect(normalizeLinkedStatus(`${alert} ${details}`)).toBeNull();
  expect(
    normalizeLinkedStatus(`“${alert}” — apparently. ${details}`)
  ).not.toBeNull();
  expect(
    normalizeLinkedStatus(
      `${alert} <a href="https://mastodon.social/tags/figures/">#figures</a>`
    )
  ).not.toBeNull();
  expect(
    normalizeLinkedStatus(`${alert}. Is the paint any better? ${details}`)
  ).not.toBeNull();
  expect(
    normalizeLinkedStatus(
      `🛒 ${alert}. Is the paint any better? ${discussion} ${details}`
    )
  ).not.toBeNull();
  expect(
    normalizeLinkedStatus(
      `${alert}. Is the paint any better? ${details} Available today!`
    )
  ).toBeNull();
  expect(normalizeLinkedStatus(`${alert} ${discussion} ${details}`)).toBeNull();
  expect(normalizeLinkedStatus(`${alert} ${discussion}`)).not.toBeNull();
  expect(
    normalizeLinkedStatus(`${alert} <a href="javascript:void(0)">Details</a>`)
  ).not.toBeNull();
  expect(
    normalizeLinkedStatus(`In Stock Now — Figure ${details}`)
  ).not.toBeNull();
  expect(
    normalizeLinkedStatus(`${alert} ${details} — my review`)
  ).not.toBeNull();
});

test.each([
  ["https://mastodon.social/@friend", "@<span>friend</span>"],
  ["https://example.org/@friend@other.social/", "@friend@other.social"],
  ["https://mastodon.online/users/friend", "Friend"],
  ["https://mastodon.social/ap/users/123", "Profile"],
  ["https://example.org/people/123", "@friend"],
  ["https://mastodon.social/@friend", "https://mastodon.social/@friend"],
])(
  "a profile link to %s labeled %s does not make a collector post a sale",
  (href, label) => {
    const message = `🛒 In Stock Now — Figure $74.21 <a class="mention" href="${href}">${label}</a>`;
    const post = normalizeLinkedStatus(message);
    expect(post?.segments[0]?.links).toMatchObject([{ href }]);
    const product = '<a href="https://example.org/products/figure">Details</a>';
    expect(normalizeLinkedStatus(`${message} ${product}`)).toBeNull();
  }
);

test("mention-like labels cannot conceal a store listing", () => {
  expect(
    normalizeLinkedStatus(
      'In Stock Now — Figure $74.21 <a href="https://example.org/products/figure">@friend</a>'
    )
  ).toBeNull();
});

test("Mastodon links preserve text, ranges and safe destinations while dropping hostile markup", () => {
  const post = normalizeMastodonStatus(
    {
      ...status,
      content:
        '<p> 🦋 &amp; <a href="https://example.org/path?a=1&amp;b=2"><span>article</span></a> <a href="http://127.0.0.1/">private</a> <a href="javascript:alert(1)">unsafe</a> <a href="https://localhost./">local</a></p>',
    },
    observedAt
  );
  if (!post) {
    throw new Error("Missing post with links");
  }
  expect(post.text).toBe("🦋 & article private unsafe local");
  expect(post?.segments).toEqual([
    {
      text: post?.text,
      links: [{ start: 5, end: 12, href: "https://example.org/path?a=1&b=2" }],
    },
  ]);
  expect(
    mastodonPostSchema.safeParse({
      ...post,
      segments: [
        {
          text: post?.text,
          links: [{ start: 1, end: 2, href: "https://169.254.169.254/" }],
        },
      ],
    }).success
  ).toBe(false);
});

test("the People directory uses the account join date and public counts, never the post date", () => {
  const account = {
    ...status.account,
    created_at: "2024-05-01T00:00:00.000Z",
    followers_count: 42,
    statuses_count: 31,
  };
  const author = normalizeMastodonStatus(
    { ...status, account },
    observedAt
  )?.author;
  expect(author?.createdAt).toBe(account.created_at);
  expect(author?.upstreamCounts).toMatchObject({ followers: 42, posts: 31 });
  expect(
    normalizeMastodonStatus(status, observedAt)?.author.createdAt
  ).toBeUndefined();
});

test("Fosstodon avatars, banners and attachments require its dedicated CDN", () => {
  const actor = "https://fosstodon.org/users/team";
  const account = {
    ...status.account,
    uri: actor,
    url: "https://fosstodon.org/@team",
  };
  const profile = (host: string) =>
    normalizeMastodonAccount(
      {
        ...account,
        avatar_static: `https://${host}/accounts/avatars/111/222/333/original/avatar.jpg`,
        header_static: `https://${host}/accounts/headers/111/222/333/original/banner.png`,
      },
      "fosstodon.org"
    );
  const photo = (host: string) =>
    normalizeMastodonStatus(
      {
        ...status,
        account,
        uri: `${actor}/statuses/123`,
        url: `${account.url}/123`,
        media_attachments: [
          {
            type: "image",
            id: "111222333",
            description: "Bird",
            url: `https://${host}/media_attachments/files/111/222/333/original/abc.jpg`,
            meta: { original: { width: 600, height: 450 } },
          },
        ],
      },
      observedAt,
      "fosstodon.org",
      "detail"
    );
  const approved = profile("cdn.fosstodon.org");
  expect(approved?.author.avatarUrl).toContain(
    "/api/protocols/mastodon/image?kind=avatar"
  );
  expect(approved?.author.bannerUrl).toContain(
    "/api/protocols/mastodon/image?kind=banner"
  );
  expect(photo("cdn.fosstodon.org")?.media[0]?.url).toContain(
    "/api/protocols/mastodon/attachment?"
  );
  for (const host of [
    "files.fosstodon.org",
    "cdn.fosstodon.org.example",
    "files.mastodon.social",
    "cdn.fosstodon.org@127.0.0.1",
  ]) {
    expect(profile(host)?.author.avatarUrl).toBeUndefined();
    expect(profile(host)?.author.bannerUrl).toBeUndefined();
    expect(photo(host)).toBeNull();
  }
});

test("read-only public polls retain labels, conceal hidden results and preserve safety gates", () => {
  const poll = {
    expired: false,
    expires_at: null,
    multiple: true,
    own_votes: [1],
    options: [
      { title: "Birds", votes_count: 0 },
      { title: "Bats", votes_count: null },
    ],
  };
  const post = normalizeMastodonStatus({ ...status, poll }, observedAt);
  expect(post?.text).toContain("• Birds (0)\n• Bats");
  expect(post?.segments[0]?.text).toBe(post?.text);
  expect(post?.capabilities?.upstreamWrite).toBe(false);
  expect(JSON.stringify(post)).not.toContain("own_votes");
  expect(
    normalizeMastodonStatus(
      { ...status, poll, visibility: "unlisted" },
      observedAt
    )
  ).toBeNull();
  expect(
    normalizeMastodonStatus({ ...status, poll, sensitive: true }, observedAt)
  ).toBeNull();
});

test("video watches request one bounded local media page and revalidate GIFV before publication", async () => {
  const source =
    "https://files.mastodon.social/media_attachments/files/111/222/333/original/film.mp4";
  const clip = {
    type: "gifv",
    url: source,
    id: "111222333",
    remote_url: null,
    description: "Flight",
    meta: { original: { width: 720, height: 480, duration: 12 } },
  };
  const row = { ...status, media_attachments: [clip] };
  const read: string[] = [];
  const result = await mastodonCandidates(
    new AbortController().signal,
    (url) => {
      const op = mastodonOperation(new URL(url));
      if (!op) {
        throw new Error("unapproved read");
      }
      read.push(op);
      return Promise.resolve(
        Response.json(op === "clips" || op === "batch" ? [row] : [])
      );
    },
    "mastodon.social",
    undefined,
    true,
    [],
    undefined,
    { global: ["motion"] }
  );
  expect(read.filter((value) => value === "clips")).toHaveLength(1);
  expect(read.at(-1)).toBe("batch");
  const [post] = result.items;
  expect(post?.media[0]?.type).toBe("video");
  expect(result.clips?.get(post?.media[0]?.url ?? "")).toBe(source);
  expect(
    mastodonOperation(
      new URL(
        mastodonUrl("mastodon.social", {
          kind: "clips",
          tag: "animation",
        }).replace("animation", "private")
      )
    )
  ).toBeUndefined();
  expect(
    normalizeMastodonStatus(
      {
        ...status,
        media_attachments: [
          {
            ...clip,
            meta: { original: { ...clip.meta.original, duration: 31 } },
          },
        ],
      },
      Date.now()
    )
  ).toBeNull();
});

const emptyTimeline = () => Promise.resolve(Response.json([]));

test("discovery rotates public subjects across origins without a viewer query", async () => {
  const pairs = new Set<string>();
  await Promise.all(
    (["mastodon.social", "mastodon.online", "fosstodon.org"] as const).map(
      async (instance) => {
        const tags: URL[] = [];
        await mastodonCandidates(
          new AbortController().signal,
          (url) => {
            const target = new URL(url);
            if (target.pathname.includes("/timelines/tag/")) {
              tags.push(target);
            }
            return emptyTimeline();
          },
          instance,
          undefined,
          false,
          [],
          undefined,
          { global: Array.from({ length: 20 }, (_, i) => `topic${i}`) }
        );
        expect(tags).toHaveLength(2);
        for (const [index, path] of tags.entries()) {
          expect(path.searchParams.get("local")).toBe("true");
          expect([...path.searchParams.keys()].toSorted()).toEqual([
            "limit",
            "local",
          ]);
          if (index < 2) {
            pairs.add(path.pathname);
          }
        }
      }
    )
  );
  expect(pairs.size).toBe(6);
});

test("shared feed readers keep related Mastodon posts only for the originating interests", async () => {
  const post = normalizeMastodonStatus(
    { ...status, content: "Robotics lab", tags: [] },
    observedAt
  );
  const discoveryContext = { interests: ["software"], level: 1 };
  const page = await readDiscoveryPage({
    mode: "trending",
    mixed: true,
    federated: true,
    cursor: null,
    signal: new AbortController().signal,
    fetch: () =>
      Promise.resolve(
        Response.json({
          items: [{ ...post, discoveryContext }],
          cursor: null,
          partial: false,
        })
      ),
  });
  const [item] = page.items;
  if (!item) {
    throw new Error("Missing related post");
  }
  const prefs = defaultNetworkPreferences();
  const legacy = mastodonPostSchema.parse(item);
  expect(externalNetworkPostRecommended(legacy, prefs, ["software"])).toBe(
    false
  );
  expect(item.discoveryContext).toEqual(discoveryContext);
  expect(externalNetworkPostRecommended(item, prefs, ["software"])).toBe(true);
  expect(externalNetworkPostRecommended(item, prefs, ["gardening"])).toBe(
    false
  );
  expect(
    externalNetworkPostRecommended(
      item,
      { ...prefs, avoidedTopics: ["robotics"] },
      ["software"]
    )
  ).toBe(false);
});

test("Mastodon retains explicit AI metadata without exposing hidden post metadata", () => {
  const row = { ...status, ai_generated: true };
  expect(normalizeMastodonStatus(row, Date.now())?.aiGenerated).toBe(true);
  expect(
    normalizeMastodonStatus({ ...row, ai_generated: "false" }, Date.now())
      ?.aiGenerated
  ).toBeUndefined();
  expect(
    normalizeMastodonStatus(
      { ...row, sensitive: true },
      Date.now(),
      "mastodon.social",
      "detail"
    )?.aiGenerated
  ).toBeUndefined();
});

test("a dense trends page leaves verification slots for rotating tags, clips and carry", () => {
  const post = normalizeMastodonStatus(status, observedAt);
  if (!post) {
    throw new Error("missing fixture");
  }
  const group = (prefix: string, size: number) =>
    Array.from({ length: size }, (_, i) => ({ ...post, id: prefix + i }));
  const result = verificationWindow([
    group("trend", 40),
    group("tag", 18),
    group("clip", 2),
    group("carry", 8),
  ]);
  expect(result.length).toBe(40);
  expect(result.slice(0, 4).map((item) => item.id)).toEqual([
    "trend0",
    "tag0",
    "clip0",
    "carry0",
  ]);
  expect(result.filter((item) => item.id.startsWith("carry"))).toHaveLength(8);
});

test("the additional public timeline advances only after revalidation", async () => {
  const paths: string[] = [];
  const result = await mastodonCandidates(
    new AbortController().signal,
    (url) => {
      paths.push(url);
      return Promise.resolve(
        Response.json(url.includes("/timelines/public") ? [{ id: "234" }] : [])
      );
    },
    "mastodon.world",
    "123"
  );
  expect(
    paths.some((path) =>
      path.includes("/timelines/public?local=true&limit=20&min_id=123")
    )
  ).toBe(true);
  expect(result.cursor).toBe("234");
});

test("active public clip sampling staggers the first three origin requests", async () => {
  const tags = new Set<string>();
  await Promise.all(
    ["mastodon.social", "mastodon.online", "fosstodon.org"].map((instance) =>
      mastodonCandidates(
        new AbortController().signal,
        (url) => {
          const target = new URL(url);
          if (mastodonOperation(target) === "clips") {
            tags.add(target.pathname);
          }
          return emptyTimeline();
        },
        instance,
        undefined,
        true,
        [],
        undefined,
        { global: Array.from({ length: 20 }, (_, i) => `topic${i}`) }
      )
    )
  );
  expect(tags.size).toBe(3);
});

test("timeline support is learned per origin without blocking its other public feeds", async () => {
  const { OriginSampling } = await import("./origin-sampling");
  const sampler = new OriginSampling();
  let timeline = 0;
  let trends = 0;
  const refresh = () =>
    mastodonCandidates(
      new AbortController().signal,
      (url) => {
        if (url.includes("timelines/public")) {
          timeline += 1;
          return Promise.resolve(new Response(null, { status: 422 }));
        }
        if (url.includes("trends/tags")) {
          trends += 1;
        }
        return Promise.resolve(Response.json([]));
      },
      "mastodon.online",
      undefined,
      false,
      [],
      undefined,
      { sampler }
    );
  const first = await refresh();
  expect(first.failed).toBe(1);
  const second = await refresh();
  expect(second.failed).toBe(0);
  expect(timeline).toBe(1);
  expect(trends).toBe(2);
});
