import { expect, test } from "bun:test";

import {
  defaultNetworkPreferences,
  networkPreferencesSchema,
} from "../network-preferences";
import { authorDid, postFixture, profileFixture } from "../testing/fixtures";
import { BlueskyClient } from "./client";
import {
  blueskyCollection,
  importStarterPack,
  starterPackPreview,
} from "./collections";
import { blueskyLabelDecision } from "./labels";
import { normalizePost } from "./normalize";
import { postViewSchema } from "./schemas";

const generator = `at://${authorDid}/app.bsky.feed.generator/science`;
const pack = `at://${authorDid}/app.bsky.graph.starterpack/demo`;

test("collection links and network settings accept bounded canonical records", () => {
  expect(
    blueskyCollection("https://bsky.app/profile/bsky.app/feed/science")
  ).toEqual({
    kind: "feed",
    uri: "at://bsky.app/app.bsky.feed.generator/science",
  });
  expect(
    blueskyCollection(
      `https://bsky.app/starter-pack/${authorDid}/demo?source=share`
    )
  ).toEqual({ kind: "pack", uri: pack });
  for (const value of [
    `${generator}?x`,
    `${generator}/other`,
    `${generator}#frag`,
    generator.replace("science", ".."),
    generator.replace("did:plc:", "evil@"),
    "https://bsky.app.evil/starter-pack/a.com/123",
    postFixture.uri,
  ]) {
    expect(blueskyCollection(value)).toBeNull();
  }
  const settings = {
    ...defaultNetworkPreferences(),
    blueskyFeeds: [generator, generator],
    blueskyLabels: { other: "warn" },
  };
  expect(networkPreferencesSchema.parse(settings)).toMatchObject({
    blueskyFeeds: [generator],
    blueskyLabels: { other: "warn" },
  });
  expect(
    networkPreferencesSchema.safeParse({
      ...settings,
      blueskyFeeds: Array.from({ length: 11 }, (_, i) => generator + i),
    }).success
  ).toBe(false);
  expect(
    networkPreferencesSchema.safeParse({
      ...settings,
      blueskyLabels: { other: "ignore" },
    }).success
  ).toBe(false);
});

test("advisory reads never relax access restrictions, age gates, or quote policy", () => {
  const value = postViewSchema.parse({
    ...postFixture,
    labels: [
      { val: "misleading" },
      { val: "negated", neg: true },
      { val: "expired", exp: "2000-01-01T00:00:00Z" },
    ],
  });
  expect(() => normalizePost(value)).toThrow();
  const post = normalizePost(value, 0, false, true);
  expect(post.labels).toEqual(["misleading"]);
  expect(blueskyLabelDecision(post).visibility).toBe("hide");
  expect(blueskyLabelDecision(post, { misleading: "warn" })).toEqual({
    visibility: "warn",
    labels: ["misleading"],
  });
  expect(blueskyLabelDecision(post, { misleading: "show" }).visibility).toBe(
    "show"
  );
  const quote = { author: { labels: ["harassment"] } };
  expect(
    blueskyLabelDecision(
      { ...post, quote },
      { misleading: "show", abuse: "warn" }
    ).visibility
  ).toBe("warn");
  expect(
    blueskyLabelDecision({ ...post, quote }, { misleading: "warn" }).visibility
  ).toBe("hide");
  for (const val of [
    "!hide",
    "!no-unauthenticated",
    "spam",
    "scam",
    "!takedown",
    "!suspend",
    "!warn",
  ]) {
    expect(() =>
      normalizePost({ ...value, labels: [{ val }] }, 0, true, true)
    ).toThrow();
  }
  expect(() =>
    normalizePost({ ...value, labels: [{ val: "porn" }] }, 0, false, true)
  ).toThrow();
});

test("handles resolve to a verified DID before a generator read", async () => {
  const client = new BlueskyClient({
    fetch: (url) => {
      if (url.includes("getProfile")) {
        return Promise.resolve(Response.json(profileFixture));
      }
      expect(new URL(url).searchParams.get("feed")).toBe(generator);
      return Promise.resolve(Response.json({ feed: [{ post: postFixture }] }));
    },
  });
  const page = await client.getFeed(generator.replace(authorDid, "bsky.app"));
  expect(page.items[0]?.id).toBe(postFixture.uri);
  client.close();
});

test("starter pack import follows server pagination, dedupes and skips opted-out entries", async () => {
  const uri = `at://${authorDid}/app.bsky.graph.list/test`;
  const list = {
    uri,
    name: "Science",
    purpose: "app.bsky.graph.defs#curatelist",
    cid: postFixture.cid,
    creator: profileFixture,
    indexedAt: postFixture.indexedAt,
  };
  const item = {
    uri: `at://${authorDid}/app.bsky.graph.listitem/test`,
    subject: profileFixture,
  };
  const reads: string[] = [];
  const client = new BlueskyClient({
    fetch: (url) => {
      const target = new URL(url);
      reads.push(target.pathname);
      if (url.includes("getStarterPack")) {
        return Promise.resolve(
          Response.json({
            starterPack: {
              uri: pack,
              record: { name: "Demo", list: uri },
              list,
              cid: list.cid,
              creator: list.creator,
              indexedAt: list.indexedAt,
            },
          })
        );
      }
      expect(target.searchParams.get("list")).toBe(uri);
      if (!target.searchParams.has("cursor")) {
        return Promise.resolve(
          Response.json({ list, items: [item], cursor: "next" })
        );
      }
      return Promise.resolve(
        Response.json({
          list,
          items: [
            item,
            {
              ...item,
              subjectOptedOut: true,
              subject: { ...profileFixture, did: "did:web:optedout.test" },
            },
          ],
        })
      );
    },
  });
  const result = await client.getStarterPack(pack);
  expect(result.members.map((member) => member.id)).toEqual([authorDid]);
  expect(reads).toHaveLength(3);
  client.close();
});

const packMember = (index: number) => ({
  id: `did:web:${index}.test`,
  handle: `${index}.test`,
});

test("imports use bounded batches and stop at the account follow limit", async () => {
  const preview = starterPackPreview.parse({
    uri: pack,
    name: "Science",
    members: Array.from({ length: 24 }, (_, i) => packMember(i)),
  });
  const batches: string[][] = [];
  await importStarterPack(
    preview,
    (_, init) => {
      batches.push(JSON.parse(String(init.body)).actors);
      return Promise.resolve({
        followed: 10,
        skipped: 0,
        full: batches.length === 2,
      });
    },
    (message) => expect(message).toContain("Followed"),
    new AbortController().signal
  );
  expect(batches.map((batch) => batch.length)).toEqual([10, 10]);
  expect(new Set(batches.flat()).size).toBe(20);
});

test("partial imports retain only selected, unverified accounts across batches", async () => {
  const members = Array.from({ length: 12 }, (_, i) => packMember(i));
  const { signal } = new AbortController();
  const messages: string[] = [];
  const remaining = await importStarterPack(
    { uri: pack, name: "Science", members },
    (_, init) => {
      const { actors }: { actors: string[] } = JSON.parse(String(init.body));
      return Promise.resolve({
        followed: actors.length - 2,
        skipped: 1,
        retryable: [actors[1]],
        full: false,
      });
    },
    (message) => messages.push(message),
    signal
  );
  expect(messages.at(-1)).toContain("Followed 8 in ASM · 2 skipped · 2");
  expect(remaining?.members).toEqual([packMember(1), packMember(11)]);
  if (!remaining) {
    throw new Error("Expected unverified accounts");
  }
  const completed = await importStarterPack(
    remaining,
    (_, init) => {
      expect(JSON.parse(String(init.body)).actors).toEqual([
        packMember(1).id,
        packMember(11).id,
      ]);
      return Promise.resolve({ followed: 2, skipped: 0, full: false });
    },
    (message) => messages.push(message),
    signal
  );
  expect(completed).toBeUndefined();
  expect(messages.at(-1)).toBe("Followed 2 in ASM · 0 skipped");
});

test("losing a batch response preserves prior failures and all unconfirmed selections", async () => {
  const members = Array.from({ length: 23 }, (_, i) => packMember(i));
  let calls = 0;
  const remaining = await importStarterPack(
    { uri: pack, name: "Science", members },
    () => {
      calls += 1;
      return calls === 1
        ? Promise.resolve({
            followed: 9,
            skipped: 0,
            retryable: [packMember(3).id],
            full: false,
          })
        : Promise.reject(new Error("Connection lost"));
    },
    () => {},
    new AbortController().signal
  );
  expect(calls).toBe(2);
  expect(remaining?.members).toEqual([packMember(3), ...members.slice(10)]);
});

test("labeler preferences preserve origin and never override another labeler's hide", () => {
  const labels = [{ val: "misleading", src: authorDid }];
  const post = normalizePost(
    postViewSchema.parse({ ...postFixture, labels }),
    0,
    false,
    true
  );
  const overrides = {
    labelers: [{ did: authorDid, visibility: "show" as const }],
  };
  expect(blueskyLabelDecision(post, overrides).visibility).toBe("show");
  const second = normalizePost(
    postViewSchema.parse({
      ...postFixture,
      labels: [...labels, { val: "misleading", src: "did:web:second.test" }],
    }),
    0,
    false,
    true
  );
  expect(blueskyLabelDecision(second, overrides).visibility).toBe("hide");
  expect(
    blueskyLabelDecision({ ...post, selfLabels: ["misleading"] }, overrides)
      .visibility
  ).toBe("hide");
});
