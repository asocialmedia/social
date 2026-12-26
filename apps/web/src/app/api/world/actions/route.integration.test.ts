import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { closePrisma, redis } from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import { disposableUsers } from "@/lib/test-support/disposable-users";
import { parseFeed } from "@/lib/world/parser";

const users = disposableUsers("World actions");
let viewer: string | null = null;
const [story] = parseFeed(
  "science",
  "<rss><channel><item><title>Discovery</title><link>https://example.org/article</link></item></channel></rss>"
);

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("@/lib/world/feed", () => ({
  worldFeed: () => ({ stories: [story] }),
}));
const { GET, POST } = await import("./route");
const { worldPage } = await import("@/lib/world/pages");
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});
const path = `http://localhost/api/world/actions?key=${story.key}`;
function send(input: unknown) {
  return POST(
    new Request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    })
  );
}
async function list() {
  const response = await GET(new Request(path));
  return response.json();
}
test("votes, mutes and eddies are scoped to the viewer", async () => {
  viewer = null;
  const guest = await send({ action: "vote", value: 1 });
  expect(guest.status).toBe(401);
  const owner = await users.create();
  viewer = owner;
  const oversized = await send({
    action: "vote",
    value: 1,
    padding: "a".repeat(9000),
  });
  expect(oversized.status).toBe(400);
  expect(
    await send({ action: "vote", value: 1 }).then((response) => response.json())
  ).toMatchObject({ amplifications: 1, vote: 1 });
  const eddie = {
    action: "eddie",
    content: "Test",
    requestId: crypto.randomUUID(),
  };
  await send(eddie);
  expect(await send(eddie).then((response) => response.json())).toMatchObject({
    eddies: 1,
  });
  const { items } = await list();
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    source: "asm",
    user: { id: owner },
    content: "Test",
    aura: 0,
    userVote: 0,
  });
  expect(Number.isFinite(Date.parse(items[0].createdAt))).toBe(true);
  const { worldEddieVote } = await import("@/lib/world/eddie-votes");
  viewer = await users.create();
  const vote = await worldEddieVote(items[0].id, viewer, 1);
  expect(await vote.json()).toMatchObject({ aura: 1, userVote: 1 });
  const voterList = await list();
  expect(voterList.items[0]).toMatchObject({ aura: 1, userVote: 1 });
  await send({ action: "delete", id: items[0].id });
  const other = await list();
  expect(other.items).toHaveLength(1);
  viewer = owner;
  const ownerList = await list();
  expect(ownerList.items[0]).toMatchObject({ aura: 1, userVote: 0 });
  await send({ action: "delete", id: items[0].id });
  const own = await list();
  expect(own.items).toHaveLength(0);
  const missing = await worldEddieVote(items[0].id, owner, 1);
  expect(missing.status).toBe(404);
  expect(
    await send({ action: "vote", value: -1 }).then((response) =>
      response.json()
    )
  ).toMatchObject({ amplifications: 0, vote: -1 });
  const page = await worldPage(
    [story],
    { viewer, source: "all", sort: "Mixed", query: "", home: false },
    null
  );
  expect(page?.stories).toHaveLength(0);
});
test("paging keeps the original order through new arrivals and rejects changed filters", async () => {
  const articles = Array.from({ length: 40 }, (_, i) => ({
    ...story,
    key: i.toString(16).padStart(64, "0"),
    url: story.url + i,
    published: Date.now() - i * 1000,
  }));
  const options = {
    viewer: "",
    source: "all",
    sort: "Latest",
    query: "",
    home: false,
  } as const;
  const first = await worldPage(articles, options, null);
  const cursor = first?.nextCursor ?? null;
  expect(cursor).toBeTruthy();
  const second = await worldPage([story, ...articles], options, cursor);
  expect(second?.stories.map((row) => row.key)).toEqual(
    articles.slice(18, 36).map((row) => row.key)
  );
  expect(
    await worldPage(articles, { ...options, query: "other" }, cursor)
  ).toBeNull();
});

test("a signed-in profile only sees matching RSS tags and its own saved state", async () => {
  const owner = await users.create();
  viewer = owner;
  const bookmarks = await import("../bookmarks/route");
  const response = await bookmarks.POST(
    new Request(`http://localhost/api/world/bookmarks?key=${story.key}`, {
      method: "POST",
    })
  );
  expect(response.status).toBe(204);
  const options: Parameters<typeof worldPage>[1] = {
    source: "all",
    sort: "Mixed",
    query: "",
    home: true,
    viewer: owner,
    context: {
      revision: 0,
      topicScope: undefined,
      selected: { id: "anime", name: "Anime", interests: ["anime"] },
      profile: { tagWeights: {}, authorWeights: {} },
      preferences: defaultNetworkPreferences(),
    },
  };
  const items = [
    { ...story, tags: ["Anime"], published: Date.now() },
    {
      ...story,
      title: "Anime",
      key: "a".repeat(64),
      published: Date.now(),
      url: "https://example.org/other",
    },
  ];
  const page = await worldPage(items, options, null);
  expect(page?.stories).toMatchObject([
    { key: story.key, saved: true, vote: 0 },
  ]);
});

test("World learns only a matching action in the issuing profile revision and forgets an undone mute", async () => {
  const { learnWorldAction } = await import("@/lib/world/feedback");
  const { getNetworkPersona, saveNetworkPreferences } = await import("@asm/db");
  const id = await users.create();
  const preferences = defaultNetworkPreferences();
  preferences.profiles[0].interests = ["software"];
  await saveNetworkPreferences(id, preferences, 0);
  const candidate = {
    ...story,
    published: Date.now(),
    tags: ["software", "politics"],
  };
  expect(await learnWorldAction(id, candidate, "0", "bookmark")).toBe(false);
  expect(
    await learnWorldAction(
      id,
      { ...candidate, tags: ["politics"] },
      "1",
      "bookmark"
    )
  ).toBe(false);
  expect(await learnWorldAction(id, candidate, "1", -1)).toBe(true);
  expect(await learnWorldAction(id, candidate, "1", 0)).toBe(true);
  expect(await learnWorldAction(id, candidate, "1", "bookmark")).toBe(true);
  const context = await getNetworkPersona(id);
  expect(context.profile.tagWeights.politics).toBeUndefined();
  expect(context.persona.signalCount).toBeGreaterThan(0);
});

test("a pinned Home page survives arrivals but honors later mutes and profile changes", async () => {
  const owner = await users.create();
  const items = Array.from({ length: 35 }, (_, i) => ({
    ...story,
    key: i.toString(16).padStart(64, "0"),
    url: story.url + i,
    title: `Software release number ${i}`,
    published: Date.now() - i * 1000,
  }));
  const context = {
    revision: 1,
    topicScope: undefined,
    selected: { id: "dev", name: "Developer", interests: ["software"] },
    profile: { tagWeights: {}, authorWeights: {} },
    preferences: defaultNetworkPreferences(),
  };
  const options = {
    viewer: owner,
    source: "all",
    sort: "Mixed",
    query: "",
    home: true,
    context,
  } as const;
  const first = await worldPage(items, options, null);
  expect(first?.stories).toHaveLength(10);
  const cursor = first?.nextCursor ?? null;
  expect(cursor).toBeTruthy();
  const { prisma } = await import("@asm/db");
  const muted = items[11].key;
  await prisma.orm.public.WorldVote.upsert({
    conflictOn: ["userId", "storyKey"],
    create: { userId: owner, storyKey: muted, value: -1 },
    update: { value: -1 },
  });
  const second = await worldPage(
    [
      {
        ...story,
        title: "Software updates for developers",
        published: Date.now(),
      },
      ...items,
    ],
    options,
    cursor
  );
  expect(second?.stories).toHaveLength(10);
  expect(second?.stories.map((item) => item.key)).toEqual(
    items
      .slice(10, 21)
      .filter((item) => item.key !== muted)
      .map((item) => item.key)
  );
  expect(
    await worldPage(
      items,
      { ...options, context: { ...context, revision: 2 } },
      cursor
    )
  ).toBeNull();
  expect(
    await worldPage(items, { ...options, viewer: "another" }, cursor)
  ).toBeNull();
});
