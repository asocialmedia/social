// Deliberately exercise rejection of unsafe source links.
// oxlint-disable no-script-url
import { expect, test } from "bun:test";

import { normalizePost } from "./bluesky/normalize";
import { postViewSchema } from "./bluesky/schemas";
import {
  authorFeedDisplay,
  defaultNetworkPreferences,
  explorePostVisible,
  discoveryPageSchema,
  mixFeedItems,
  readDiscoveryPage,
  warmDiscoveryHead,
  discardWarmDiscovery,
  externalSelection,
  externalFeedbackSchema,
  externalFeedbackKey,
  filterExternalRecommendations,
  externalReplyTarget,
} from "./discovery";
import { postFixture } from "./testing/fixtures";

const external = normalizePost(postViewSchema.parse(postFixture));

test("Explore search revisits seen posts while enforcing moderation and avoided topics", () => {
  const preferences = defaultNetworkPreferences();
  const settings = { preferences };
  const id = "https://mastodon.social/users/reader/statuses/42";
  const post = {
    id,
    external: {
      ...external,
      id,
      source: "mastodon" as const,
      text: "Software compiler benchmark",
      media: [],
      labels: [],
      author: {
        ...external.author,
        labels: [],
        source: "mastodon" as const,
        id: "https://mastodon.social/users/reader",
        handle: "reader@mastodon.social",
        url: "https://mastodon.social/@reader",
      },
    },
  };
  const seen = new Set([id]);
  expect(explorePostVisible(post, settings, seen, "")).toBe(false);
  expect(explorePostVisible(post, settings, seen, "  ")).toBe(false);
  preferences.profiles = [
    {
      id: preferences.activeProfileId,
      name: "Garden",
      interests: ["gardening"],
    },
  ];
  expect(explorePostVisible(post, settings, new Set(), "")).toBe(false);
  expect(explorePostVisible(post, settings, seen, "compiler")).toBe(true);
  expect(
    explorePostVisible({ ...post, moderated: true }, settings, seen, "compiler")
  ).toBe(false);
  expect(
    explorePostVisible(
      { ...post, explicitContent: true },
      settings,
      seen,
      "compiler"
    )
  ).toBe(false);
  preferences.avoidedTopics = ["software"];
  expect(explorePostVisible(post, settings, seen, "compiler")).toBe(false);
});

test("responding keeps the canonical external parent and original author preview", () => {
  const target = externalReplyTarget(external);
  expect(target.externalSource).toBe(external);
  expect(target.externalParentUri).toBe(external.id);
  expect(target.content).toBe(external.text);
  expect(target.username).toBe(external.author.handle);
  expect(target.avatarUrl).toBe(external.author.avatarUrl ?? null);
  expect("parentPostId" in target).toBe(false);
});
const options = {
  createdAt: (post: { createdAt: string }) => post.createdAt,
  id: (post: { id: string }) => post.id,
  latest: true,
  source: "all" as const,
};

test("Latest merges source timestamps without manufacturing asocialmedia identities", () => {
  const native = [{ createdAt: "2026-10-15T00:00:00.000Z", id: "local" }];
  const items = mixFeedItems(native, [external], options);
  expect(items.map((item) => item.kind)).toEqual(["bluesky", "asm"]);
  expect(items[0]?.value).toBe(external);
});

test("ranked blending keeps native order and deduplicates external originals", () => {
  const native = [
    { createdAt: "2026-10-10T00:00:00.000Z", id: "a" },
    { createdAt: "2026-10-15T00:00:00.000Z", id: "b" },
  ];
  const rows = mixFeedItems(native, [external, external], {
    ...options,
    latest: false,
  });
  expect(rows.map((row) => row.id)).toEqual([
    "asm:a",
    `bluesky:${external.id}`,
    "asm:b",
  ]);
});

test("source filters exclude the other network", () => {
  const native = [{ createdAt: external.createdAt, id: "local" }];
  expect(
    mixFeedItems(native, [external], { ...options, source: "asm" }).map(
      (item) => item.kind
    )
  ).toEqual(["asm"]);
  expect(
    mixFeedItems(native, [external], { ...options, source: "bluesky" }).map(
      (item) => item.kind
    )
  ).toEqual(["bluesky"]);
});

test("discovery boundary rejects unsafe links and incomplete remote data", () => {
  expect(
    discoveryPageSchema.safeParse({
      cursor: null,
      items: [{ ...external, url: "javascript:alert(1)" }],
      partial: false,
    }).success
  ).toBe(false);
  expect(
    discoveryPageSchema.safeParse({
      cursor: null,
      items: [{ id: external.id }],
      partial: false,
    }).success
  ).toBe(false);
});

test("not-interested feedback filters a post without changing source counts", () => {
  const originalCounts = { ...external.upstreamCounts };
  const next = { ...external, id: `${external.id}2` };
  const feedback = {
    authorId: external.author.id,
    postId: external.id,
    scope: "post" as const,
  };
  const excluded = new Set([externalFeedbackKey(feedback)]);
  expect(filterExternalRecommendations([external, next], excluded)).toEqual([
    next,
  ]);
  expect(external.upstreamCounts).toEqual(originalCounts);
  excluded.delete(externalFeedbackKey(feedback));
  expect(filterExternalRecommendations([external, next], excluded)).toEqual([
    external,
    next,
  ]);
});

test("muting an external author filters their future posts across modes", () => {
  const sameAuthor = { ...external, id: `${external.id}2` };
  const otherAuthor = {
    ...external,
    author: { ...external.author, id: "did:plc:another" },
    id: `${external.id}3`,
  };
  const excluded = new Set([
    externalFeedbackKey({
      authorId: external.author.id,
      postId: external.id,
      scope: "author",
    }),
  ]);
  expect(
    filterExternalRecommendations([external, sameAuthor, otherAuthor], excluded)
  ).toEqual([otherAuthor]);
  expect(filterExternalRecommendations([external], new Set())).toEqual([
    external,
  ]);
});

test("feedback cannot target asocialmedia IDs or unsupported feedback types", () => {
  expect(
    externalFeedbackSchema.safeParse({
      authorId: "did:plc:alice",
      postId: "local-asm-id",
      scope: "post",
    }).success
  ).toBe(false);
  expect(
    externalFeedbackSchema.safeParse({
      authorId: "did:plc:alice",
      postId: "at://did:plc:alice/app.bsky.feed.post/abc",
      scope: "vote",
    }).success
  ).toBe(false);
});

test("a sparse network cannot reserve the first ranked slot for an old post", () => {
  const old = new Date(Date.now() - 6 * 86_400_000).toISOString();
  const fresh = new Date().toISOString();
  const native = [
    { id: "old", createdAt: old },
    { id: "recent", createdAt: fresh },
  ];
  const remote = Array.from({ length: 25 }, (_, i) => ({
    ...external,
    id: `remote-${i}`,
    createdAt: fresh,
  }));
  const rows = mixFeedItems(native, remote, { ...options, latest: false });
  expect(rows[0]?.kind).toBe("bluesky");
  expect(rows[1]?.id).toBe("asm:recent");
  expect(rows[8]?.id).toBe("asm:old");
  expect(new Set(rows.map((item) => item.id)).size).toBe(27);
  expect(rows.at(-1)?.id).toBe("bluesky:remote-24");
  expect(
    mixFeedItems(native, remote, {
      ...options,
      latest: false,
      source: "asm",
    }).map((r) => r.id)
  ).toEqual(["asm:old", "asm:recent"]);
});
test("stale upstream posts also yield to fresh native posts without being lost", () => {
  const native = ["a", "b"].map((id) => ({
    id,
    createdAt: new Date().toISOString(),
  }));
  const rows = mixFeedItems(
    native,
    [
      {
        ...external,
        createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      },
    ],
    { ...options, latest: false }
  );
  expect(rows.map((row) => row.kind)).toEqual(["asm", "asm", "bluesky"]);
});

test.each(["posts", "replies", "media"] as const)(
  "web and native %s tabs choose a single state on empty pages, retries and completion",
  (tab) => {
    const empty = { count: 0, tab, loading: false, failed: false, more: false };
    expect(authorFeedDisplay(empty)).toMatchObject({
      kind: "empty",
      action: null,
    });
    expect(authorFeedDisplay({ ...empty, more: true })).toMatchObject({
      kind: "empty",
      action: `Check older ${tab}`,
    });
    for (const count of [0, 2]) {
      const page = { ...empty, count, more: true };
      expect(
        authorFeedDisplay({ ...page, failed: true, loading: true }).kind
      ).toBe("error");
      expect(authorFeedDisplay({ ...page, failed: true }).kind).toBe("error");
      expect(authorFeedDisplay({ ...page, loading: true }).kind).toBe(
        "loading"
      );
    }
    expect(authorFeedDisplay({ ...empty, count: 1, more: true }).kind).toBe(
      "more"
    );
    expect(authorFeedDisplay({ ...empty, count: 1 }).kind).toBe("done");
  }
);

test("All networks includes both external sources and each network can be read alone", () => {
  const federated = {
    ...external,
    id: "https://mastodon.social/users/reader/statuses/42",
    source: "mastodon" as const,
  };
  const native = [{ id: "local", createdAt: external.createdAt }];
  const rows = [external, federated];
  expect(externalSelection("all")).toBe(true);
  expect(mixFeedItems(native, rows, options).map((item) => item.kind)).toEqual([
    "asm",
    "bluesky",
    "mastodon",
  ]);
  for (const source of ["asm", "bluesky", "mastodon"] as const) {
    expect(
      mixFeedItems(native, rows, { ...options, source }).map(
        (item) => item.kind
      )
    ).toEqual([source]);
  }
});

test("A Mastodon selection sends capabilities and rejects AT results from older servers", async () => {
  const page = await readDiscoveryPage({
    mastodonOnly: true,
    cursor: null,
    mode: "latest",
    signal: new AbortController().signal,
    fetch(url) {
      const query = new URL(url, "https://example.org").searchParams;
      expect(query.get("source")).toBe("mastodon");
      expect(query.get("mixed")).toBe("1");
      expect(query.get("federated")).toBe("1");
      return Promise.resolve(
        Response.json({ items: [external], cursor: null, partial: false })
      );
    },
  });
  expect(page.items).toEqual([]);
});

test("mixed readers keep the primary UUID usable across a web rollback", async () => {
  const primary = crypto.randomUUID();
  const windowId = crypto.randomUUID();
  await readDiscoveryPage({
    mixed: true,
    federated: true,
    cursor: `${primary}.${windowId}`,
    mode: "latest",
    signal: new AbortController().signal,
    fetch(url) {
      const query = new URL(url, "https://example.org").searchParams;
      expect(query.get("cursor")).toBe(primary);
      expect(query.get("window")).toBe(windowId);
      return Promise.resolve(
        Response.json({ items: [], cursor: null, partial: false })
      );
    },
  });
});

test("single-use warm discovery coalesces reads and never crosses viewer, source, revision, refresh or visibility resets", async () => {
  const calls: string[] = [];
  const warmOptions = {
    mode: "personalized" as const,
    locale: "en",
    profile: "everyday",
    warmScope: "viewer/1",
    content: "video" as const,
    mixed: true,
    federated: true,
    fetch: (url: string) => {
      calls.push(url);
      return Promise.resolve(
        Response.json({
          cursor: null,
          items: [
            { ...external, text: url.includes("prefetch") ? "warm" : "cold" },
          ],
          partial: false,
        })
      );
    },
  };
  const read = async (
    override: Partial<Parameters<typeof readDiscoveryPage>[0]> = {}
  ) => {
    const page = await readDiscoveryPage({
      ...warmOptions,
      cursor: null,
      signal: new AbortController().signal,
      ...override,
    });
    return page.items[0]?.text;
  };
  warmDiscoveryHead(warmOptions);
  warmDiscoveryHead(warmOptions);
  expect(calls).toHaveLength(1);
  expect(await read({ warmScope: "other/1" })).toBe("cold");
  expect(await read({ warmScope: "viewer/2" })).toBe("cold");
  expect(await read({ mixed: false })).toBe("cold");
  expect(await read({ refresh: true })).toBe("cold");
  expect(await read()).toBe("warm");
  expect(calls).toHaveLength(5);
  expect(await read()).toBe("cold");
  warmDiscoveryHead(warmOptions);
  discardWarmDiscovery();
  expect(await read()).toBe("cold");
  let attempts = 0;
  warmDiscoveryHead({
    ...warmOptions,
    fetch: () => {
      attempts += 1;
      return Promise.resolve(new Response(null, { status: 503 }));
    },
    wait: () => Promise.resolve(),
  });
  expect(await read()).toBe("cold");
  expect(attempts).toBe(1);
});
