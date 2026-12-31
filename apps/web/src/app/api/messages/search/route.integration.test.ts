import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";
import { GROUP_ADD_REFUSAL_COPY } from "@asm/db/messages/dens";

import { DEN_USER_SEARCH_RATE_LIMIT } from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Message user search tests");
const tables = prisma.orm.public;
const keyword = `picker${crypto.randomUUID().slice(0, 8)}`;
let viewer: string;
let open: string;
let guarded: string;
let closed: string;
let followsViewer: string;
const rateKey = () =>
  `ratelimit:${DEN_USER_SEARCH_RATE_LIMIT.bucket}:${viewer}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({ result: { user: { id: viewer } } }),
}));
const { GET } = await import("./route");

beforeAll(async () => {
  [viewer, open, guarded, closed, followsViewer] = await Promise.all(
    Array.from({ length: 5 }, () => users.create())
  );
  await Promise.all([
    tables.Users.where({ id: open }).updateFirst({
      displayName: `${keyword} open`,
      groupAddPolicy: "EVERYONE",
    }),
    tables.Users.where({ id: guarded }).updateFirst({
      displayName: `${keyword} guarded`,
      groupAddPolicy: "FOLLOWING_ONLY",
    }),
    tables.Users.where({ id: closed }).updateFirst({
      displayName: `${keyword} closed`,
      groupAddPolicy: "NO_DIRECT_ADDS",
    }),
    tables.Users.where({ id: followsViewer }).updateFirst({
      displayName: `${keyword} follows`,
      groupAddPolicy: "FOLLOWING_ONLY",
    }),
    tables.Follows.createAll([
      { followerId: viewer, followingId: closed },
      { followerId: viewer, followingId: guarded },
      { followerId: closed, followingId: viewer },
      { followerId: followsViewer, followingId: viewer },
    ]),
    tables.MessageIdentities.create({
      encryptedPrivateKey: "encrypted-key",
      kdfIterations: 600_000,
      publicKey: "public-key",
      salt: "salt",
      userId: closed,
    }),
  ]);
});
afterAll(async () => {
  try {
    await redis.del(rateKey());
    await users.clean();
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

async function search(query: string, context?: string) {
  const url = new URL("http://localhost/api/messages/search");
  url.searchParams.set("q", query);
  if (context) {
    url.searchParams.set("context", context);
  }
  const response = await GET(new Request(url));
  expect(response.status).toBe(200);
  return (await response.json()) as {
    users: {
      addRefusal: "NO_DIRECT_ADDS" | "NOT_FOLLOWING_YOU" | null;
      hasIdentity: boolean;
      id: string;
    }[];
  };
}

test("message picker follows the viewer's outgoing edges and omits den refusals", async () => {
  const results = await Promise.all([
    search(keyword),
    search(keyword, "groups"),
  ]);
  for (const { users: candidates } of results) {
    expect(candidates).toHaveLength(2);
    expect(candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          addRefusal: null,
          hasIdentity: true,
          id: closed,
        }),
        expect.objectContaining({
          addRefusal: null,
          hasIdentity: false,
          id: guarded,
        }),
      ])
    );
  }
});

test("den picker includes non-follows and reports each candidate's own permission", async () => {
  const { users: candidates } = await search(keyword, "den");
  expect(candidates).toHaveLength(4);
  expect(candidates).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ addRefusal: null, id: open }),
      expect.objectContaining({ addRefusal: null, id: followsViewer }),
      expect.objectContaining({ addRefusal: "NOT_FOLLOWING_YOU", id: guarded }),
      expect.objectContaining({ addRefusal: "NO_DIRECT_ADDS", id: closed }),
    ])
  );
  expect(GROUP_ADD_REFUSAL_COPY.NO_DIRECT_ADDS).toBeTruthy();
});

test("an empty search answers without consuming Redis quota", async () => {
  const prior = await redis.zcard(rateKey());
  expect(await search(" ")).toEqual({ users: [] });
  expect(await redis.zcard(rateKey())).toBe(prior);
});
