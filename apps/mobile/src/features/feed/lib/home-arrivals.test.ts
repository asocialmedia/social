import { beforeEach, expect, mock, test } from "bun:test";

import { emptySnapshot } from "@/lib/cache/persistent-cache";

let previous = emptySnapshot<{ source: string; id: string }>();
let saved = emptySnapshot<true>();
let read = () => Promise.resolve(saved);
mock.module("@/lib/cache/persistent-file", () => ({
  readSnapshot: (file: string) =>
    file === "viewed-home-v1-personalized" ? Promise.resolve(previous) : read(),
  writeSnapshot: (_file: string, snapshot: typeof saved) => {
    saved = snapshot;
    return Promise.resolve();
  },
}));
mock.module("expo-secure-store", () => ({
  getItemAsync: () => Promise.resolve(null),
}));
const { createHomeArrivals, externalArrivalKeys } =
  await import("./home-arrivals");

beforeEach(() => {
  previous = emptySnapshot();
  saved = emptySnapshot();
  read = () => Promise.resolve(saved);
});

const key = (id: string) => id;
test("a view on another Home tab and an accepted batch survive paging, refresh and restart", async () => {
  const app = createHomeArrivals();
  const incoming = [
    "asm:one",
    "bluesky:two",
    "mastodon:three",
    "world:four",
    "asm:one",
  ];
  const accepted = ["bluesky:two", "world:four"];
  app.record("a", ["asm:one"]);
  expect(app.unseen("a", incoming, key)).toEqual([
    "bluesky:two",
    "mastodon:three",
    "world:four",
  ]);
  app.record("a", accepted);
  expect(app.unseen("a", incoming, key)).toEqual(["mastodon:three"]);
  await app.flush();
  const reopened = createHomeArrivals();
  await reopened.hydrate();
  expect(reopened.unseen("a", incoming, key)).toEqual(["mastodon:three"]);
  expect(reopened.unseen("b", incoming, key)).toEqual(incoming.slice(0, 4));
  expect(reopened.unseen("a", ["asm:two", "bluesky:one"], key)).toEqual([
    "asm:two",
    "bluesky:one",
  ]);
  await reopened.clear();
  const loggedOut = createHomeArrivals();
  await loggedOut.hydrate();
  expect(loggedOut.unseen("a", incoming, key)).toHaveLength(4);
});

test("views during hydration win and a late read cannot undo a clear", async () => {
  const app = createHomeArrivals();
  const loading = Promise.withResolvers<typeof saved>();
  read = () => loading.promise;
  const pending = app.hydrate();
  app.record("a", ["asm:new"]);
  const snapshot = {
    version: 1,
    entries: {
      "home:a:asm:old": { data: true as const, fetchedAt: Date.now() },
    },
  };
  loading.resolve(snapshot);
  await pending;
  expect(app.unseen("a", ["asm:new", "asm:old"], key)).toEqual([]);
  await app.clear();
  const late = Promise.withResolvers<typeof saved>();
  read = () => late.promise;
  const hydrate = app.hydrate();
  await app.clear();
  late.resolve(snapshot);
  await hydrate;
  expect(app.unseen("a", ["asm:old"], key)).toEqual(["asm:old"]);
});

test("stale and future receipts expire and remembered IDs stay bounded", async () => {
  saved.entries["home:a:asm:old"] = {
    data: true,
    fetchedAt: Date.now() - 86_400_001,
  };
  saved.entries["home:a:asm:future"] = {
    data: true,
    fetchedAt: Date.now() + 60_000,
  };
  const app = createHomeArrivals();
  await app.hydrate();
  expect(app.unseen("a", ["asm:old", "asm:future"], key)).toHaveLength(2);
  app.record(
    "a",
    Array.from({ length: 1600 }, (_, i) => `asm:${i}`)
  );
  await app.flush();
  expect(Object.keys(saved.entries)).toHaveLength(1152);
  expect(app.unseen("a", ["asm:0", "asm:1599"], key)).toEqual(["asm:0"]);
});

test("first upgrade recognizes only matching recent For you views, without copying post data", async () => {
  previous.entries["personalized:a:all|at://alpha"] = {
    data: { source: "bluesky", id: "at://alpha" },
    fetchedAt: Date.now(),
  };
  previous.entries["personalized:a:all|at://other"] = {
    data: { source: "bluesky", id: "at://invalid" },
    fetchedAt: Date.now(),
  };
  const app = createHomeArrivals();
  await app.hydrate();
  const posts = ["bluesky:at://alpha", "bluesky:at://invalid"];
  expect(app.unseen("a", posts, key)).toEqual([posts[1]]);
  expect(app.unseen("b", posts, key)).toEqual(posts);
  await app.flush();
  expect(Object.values(saved.entries).map((entry) => entry.data)).toEqual([
    true,
  ]);
});

test("a publisher recaptioning the same article photo cannot create another unseen alert", async () => {
  const post = {
    id: "first",
    source: "bluesky" as const,
    author: { id: "publisher" },
    media: [
      { type: "image" as const, url: "https://cdn.example/photo", alt: "" },
    ],
    externalLink: {
      url: "https://example.org/story",
      title: "Headline",
      description: "",
    },
  };
  const repeated = {
    ...post,
    id: "second",
    externalLink: {
      ...post.externalLink,
      url: "https://example.org/story/?utm_source=share",
    },
  };
  const app = createHomeArrivals();
  expect(app.unseen("a", [post, repeated], externalArrivalKeys)).toEqual([
    post,
  ]);
  app.record("a", externalArrivalKeys(post));
  await app.flush();
  expect(JSON.stringify(saved)).not.toContain("example.org");
  const reopened = createHomeArrivals();
  await reopened.hydrate();
  expect(reopened.unseen("a", [repeated], externalArrivalKeys)).toEqual([]);
  expect(reopened.unseen("b", [repeated], externalArrivalKeys)).toEqual([
    repeated,
  ]);
  for (const independent of [
    { ...repeated, author: { id: "another" } },
    {
      ...repeated,
      media: [
        {
          type: "image" as const,
          alt: "",
          url: "https://cdn.example/different",
        },
      ],
    },
    { ...repeated, replyTo: "root" },
    { ...repeated, quotedUri: "quote" },
    {
      ...repeated,
      externalLink: {
        ...post.externalLink,
        url: "https://example.org/different",
      },
    },
  ]) {
    expect(reopened.unseen("a", [independent], externalArrivalKeys)).toEqual([
      independent,
    ]);
  }
});
