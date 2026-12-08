import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, externalFollowState, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";
import { protocolRequestHeaders } from "@/lib/test-support/protocol-request-headers";

const users = disposableUsers("Bluesky follow tests");
const tables = prisma.orm.public;
let reader: string;
let signedIn = true;
let offline = false;
let reads = 0;
let did: string;
const author = () => ({
  description: "TypeScript frontend developer",
  displayName: "Example",
  handle: "example.test",
  id: did,
  labels: [],
  source: "bluesky" as const,
  upstreamCounts: {},
  url: "https://bsky.app/profile/example.test",
});
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () =>
    Promise.resolve(signedIn ? { user: { id: reader } } : null),
}));
mock.module("@/lib/protocols/service", () => ({
  readBlueskyProfileResource: () => {
    reads += 1;
    return offline
      ? Promise.reject(new Error("offline"))
      : Promise.resolve(author());
  },
  verifyBlueskyFollowTarget: () => {
    reads += 1;
    return offline ? Promise.reject(new Error("offline")) : Promise.resolve();
  },
}));
const { GET, POST } = await import("./route");
function mutationHeaders() {
  const headers = protocolRequestHeaders();
  headers.set("content-type", "application/json");
  return headers;
}
const request = (body: unknown) =>
  new Request("http://localhost/api/protocols/bluesky/follows", {
    body: JSON.stringify(body),
    headers: mutationHeaders(),
    method: "POST",
  });
const signalPrefix = () => `rec:network:v1:{${reader}:default}`;

beforeEach(async () => {
  reader = await users.create();
  did = `did:web:${crypto.randomUUID()}.example.test`;
  signedIn = true;
  offline = false;
  reads = 0;
});
afterEach(async () => {
  await tables.ExternalFollows.where({
    authorDid: did,
    userId: reader,
  }).deleteAndCount();
  await tables.ExternalAuthors.where({ did }).deleteAndCount();
  await redis.del(
    ...["time", "signals", "dedupe", "generation"].map(
      (suffix) => `${signalPrefix()}:${suffix}`
    ),
    `rec:suggestions:version:${reader}`
  );
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const query = "http://localhost/api/protocols/bluesky/follows";
const follow = (active: boolean) => POST(request({ active, actor: did }));

test("follows require ASM sign-in and persist the author and reader's network signal", async () => {
  const response = await follow(true);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ following: true });
  expect(await externalFollowState(reader, did)).toBe(true);
  expect(await tables.ExternalAuthors.first({ did })).toMatchObject({
    handle: "example.test",
  });
  const signals = await redis.hvals(`${signalPrefix()}:signals`);
  expect(signals.map((value) => JSON.parse(value))).toEqual([
    expect.objectContaining({
      authorId: `bluesky:${did}`,
      kind: "follow",
      tags: expect.arrayContaining(["typescript"]),
    }),
  ]);
  expect(reads).toBe(2);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  signedIn = false;
  const denied = await follow(false);
  expect(denied.status).toBe(401);
  expect(await externalFollowState(reader, did)).toBe(true);
  const guest = await GET(
    new Request(query, { headers: protocolRequestHeaders() })
  );
  expect(guest.status).toBe(401);
});

test("duplicate follows and removal succeed during provider outages", async () => {
  const created = await follow(true);
  expect(created.status).toBe(200);
  offline = true;
  reads = 0;
  const duplicate = await follow(true);
  expect(await duplicate.json()).toEqual({ following: true });
  expect(
    await tables.ExternalFollows.where({ authorDid: did, userId: reader }).all()
  ).toHaveLength(1);
  const removed = await follow(false);
  expect(await removed.json()).toEqual({ following: false });
  expect(await externalFollowState(reader, did)).toBe(false);
  expect(reads).toBe(0);
  expect(await redis.hlen(`${signalPrefix()}:signals`)).toBe(0);
});

test("failed verification, invalid input, and cross-site writes create no references", async () => {
  offline = true;
  const unavailable = await follow(true);
  expect(unavailable.status).toBe(503);
  const invalid = await POST(
    request({ active: true, actor: "https://invalid.test" })
  );
  expect(invalid.status).toBe(400);
  const cross = request({ active: true, actor: did });
  cross.headers.set("origin", "https://untrusted.test");
  const forbidden = await POST(cross);
  expect(forbidden.status).toBe(403);
  expect(await externalFollowState(reader, did)).toBe(false);
  expect(await tables.ExternalAuthors.first({ did })).toBeNull();
});
