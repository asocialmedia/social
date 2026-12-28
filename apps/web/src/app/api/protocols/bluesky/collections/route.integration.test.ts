import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import {
  closePrisma,
  externalFollowState,
  prisma,
  redis,
  setExternalBlock,
  saveNetworkPreferences,
} from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import { disposableUsers } from "@/lib/test-support/disposable-users";
import { protocolRequestHeaders } from "@/lib/test-support/protocol-request-headers";

const users = disposableUsers("Bluesky collections");
const pack = "at://did:plc:example/app.bsky.graph.starterpack/developers";
const feed = "at://did:plc:example/app.bsky.feed.generator/software";
const endpoint = "http://localhost/api/protocols/bluesky/collections";
const actor = () => `did:web:${crypto.randomUUID()}.test`;
const member = actor();
const blocked = actor();
const foreign = actor();
let userId: string;
let signedIn = true;
const author = (id: string) => ({
  id,
  displayName: "Example",
  handle: id.slice(8),
  source: "bluesky" as const,
  labels: [],
  upstreamCounts: {},
  url: `https://bsky.app/profile/${id}`,
});
const post = (key: string, id: string, labels: string[] = []) => ({
  id: `at://${id}/app.bsky.feed.post/${key}`,
  author: author(id),
  createdAt: new Date().toISOString(),
  indexedAt: new Date().toISOString(),
  languages: ["en"],
  labels,
  source: "bluesky" as const,
  text: "An ordinary post about programming",
  segments: [],
  media: [],
  revision: "cid",
  upstreamCounts: { likes: 0, replies: 0, quotes: 0, reposts: 0 },
  url: `https://bsky.app/profile/${id}/post/${key}`,
});
mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () =>
    Promise.resolve(signedIn ? { user: { id: userId } } : null),
}));
const originalFetch = globalThis.fetch;
const originalService = process.env.PROTOCOLS_SERVICE_URL;
const originalToken = process.env.PROTOCOLS_INTERNAL_TOKEN;
const { GET, POST } = await import("./route");

function request(actors?: string[], params?: Record<string, string>) {
  const headers = protocolRequestHeaders();
  headers.set("content-type", "application/json");
  return new Request(`${endpoint}?${new URLSearchParams(params ?? { pack })}`, {
    headers,
    method: actors ? "POST" : "GET",
    body: actors ? JSON.stringify({ actors, uri: pack }) : undefined,
  });
}

beforeAll(async () => {
  userId = await users.create();
  await setExternalBlock(userId, blocked, true);
  process.env.PROTOCOLS_SERVICE_URL = "http://protocols.test";
  process.env.PROTOCOLS_INTERNAL_TOKEN = "local-fixture";
  globalThis.fetch = Object.assign(
    mock((input: string | URL | Request) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("http://protocols.test");
      if (url.pathname.endsWith("/starter-pack")) {
        return Promise.resolve(
          Response.json({
            name: "Developers",
            uri: pack,
            members: [author(member), author(blocked)],
          })
        );
      }
      if (url.pathname.endsWith("/feed")) {
        expect(url.searchParams.get("feed")).toBe(feed);
        expect(url.searchParams.get("advisory")).toBe("1");
        expect(url.searchParams.has("explicit")).toBe(false);
        return Promise.resolve(
          Response.json({
            cursor: "next",
            items: [
              post("good", member, ["misleading"]),
              post("abuse", member, ["harassment"]),
              post("blocked", blocked),
              { ...post("quote", member), quote: post("nested", blocked) },
            ],
          })
        );
      }
      expect(url.pathname).toBe("/v1/bluesky/account-status");
      expect(url.searchParams.get("actor")).toBe(member);
      return Promise.resolve(Response.json({ status: "active" }));
    }),
    { preconnect: originalFetch.preconnect }
  );
});

afterAll(async () => {
  globalThis.fetch = originalFetch;
  if (originalService === undefined) {
    delete process.env.PROTOCOLS_SERVICE_URL;
  } else {
    process.env.PROTOCOLS_SERVICE_URL = originalService;
  }
  if (originalToken === undefined) {
    delete process.env.PROTOCOLS_INTERNAL_TOKEN;
  } else {
    process.env.PROTOCOLS_INTERNAL_TOKEN = originalToken;
  }
  await prisma.orm.public.ExternalFollows.where({ userId }).deleteAndCount();
  await prisma.orm.public.ExternalAuthors.where({
    did: member,
  }).deleteAndCount();
  await prisma.orm.public.ExternalBlocks.where({ userId }).deleteAndCount();
  await users.clean();
  await redis.del(`rec:suggestions:version:${userId}`);
  redis.disconnect();
  await closePrisma();
});

test("guests cannot read collections or import follows", async () => {
  signedIn = false;
  const read = await GET(request());
  const write = await POST(request([member]));
  expect(read.status).toBe(401);
  expect(write.status).toBe(401);
  signedIn = true;
});
test("preview and import exclude blocked, nonmembers and previous follows", async () => {
  const preview = await GET(request());
  expect(await preview.json()).toMatchObject({ members: [{ id: member }] });
  const first = await POST(request([member, blocked, foreign]));
  expect(await first.json()).toEqual({ followed: 1, skipped: 2, full: false });
  expect(await externalFollowState(userId, member)).toBe(true);
  expect(await externalFollowState(userId, blocked)).toBe(false);
  expect(await externalFollowState(userId, foreign)).toBe(false);
  const second = await POST(request([member]));
  expect(await second.json()).toEqual({ followed: 0, skipped: 1, full: false });
});
test("pins and label preferences persist together and generator pages exclude blocked quotes", async () => {
  await saveNetworkPreferences(
    userId,
    {
      ...defaultNetworkPreferences(),
      blueskyFeeds: [feed],
      blueskyLabels: { misleading: "warn" },
    },
    0
  );
  const result = await GET(request(undefined, { feed }));
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
    cursor: "next",
    items: [{ id: post("good", member).id }],
  });
});
