import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import {
  closePrisma,
  prisma,
  redis,
  saveNetworkPreferences,
  SYSTEM_MODERATION_USER_ID,
} from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

const cacheKey = "trending:users:global:v2";
let viewer: string | undefined;
let top: string;
let third: string;
let signedIn: string;
let systemCreated = false;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));

const { GET } = await import("./route");

beforeEach(async () => {
  top = crypto.randomUUID();
  third = crypto.randomUUID();
  signedIn = crypto.randomUUID();
  viewer = undefined;
  await redis.del(cacheKey);
  await prisma.orm.public.Users.createAll(
    [top, third, signedIn].map((id, rank) => ({
      aura: 9000 - rank,
      displayName: `Trending fixture ${rank}`,
      id,
      username: `trending-${id}`,
    }))
  );
  await prisma.orm.public.Follows.create({
    followerId: signedIn,
    followingId: third,
  });
  systemCreated = !(await prisma.orm.public.Users.where({
    id: SYSTEM_MODERATION_USER_ID,
  }).first());
  if (systemCreated) {
    await prisma.orm.public.Users.create({
      aura: 10_000,
      displayName: "System user",
      id: SYSTEM_MODERATION_USER_ID,
      username: `system-${crypto.randomUUID()}`,
    });
  }
});

afterEach(async () => {
  await redis.del(cacheKey);
  const ids = [
    top,
    third,
    signedIn,
    ...(systemCreated ? [SYSTEM_MODERATION_USER_ID] : []),
  ];
  await prisma.orm.public.Users.where((user) =>
    user.id.in(ids)
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

interface SuggestedUser {
  _count: { followers: number };
  id: string;
}

async function readSuggestions(): Promise<SuggestedUser[]> {
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("vary")).toBe("Cookie, Authorization");
  return response.json();
}

describe("trending users with Redis and PostgreSQL", () => {
  test("ranks by actual follower counts, excludes the system user, and caches guest results", async () => {
    const users = await readSuggestions();
    expect(users[0]).toMatchObject({ _count: { followers: 1 }, id: third });
    expect(users.map(({ id }) => id)).not.toContain(SYSTEM_MODERATION_USER_ID);
    expect(await redis.ttl(cacheKey)).toBeGreaterThan(0);
  });

  test("a warmed guest cache cannot return the viewer in signed-in suggestions", async () => {
    const guest = await readSuggestions();
    expect(guest.map(({ id }) => id)).toContain(signedIn);
    expect(await redis.exists(cacheKey)).toBe(1);

    viewer = signedIn;
    const suggestions = await readSuggestions();
    const accounts = suggestions.map(({ id }) => id);
    expect(accounts).not.toContain(signedIn);
    expect(accounts).not.toContain(SYSTEM_MODERATION_USER_ID);
    expect(accounts).toContain(top);
  });

  test("rechecks cached moderation and honors explicit opt-in without lifting bans", async () => {
    await readSuggestions();
    await prisma.orm.public.Users.where({ id: top }).updateFirst({
      bio: "18+ adult content creator #nsfw",
    });
    await prisma.orm.public.Users.where({ id: third }).updateFirst({
      banned: true,
    });
    const suggestions = await readSuggestions();
    const guests = suggestions.map(({ id }) => id);
    expect(guests).toContain(signedIn);
    expect(guests).not.toContain(top);
    expect(guests).not.toContain(third);

    viewer = signedIn;
    await saveNetworkPreferences(
      signedIn,
      { ...defaultNetworkPreferences(), birthdayInput: "1990-01-01" },
      0
    );
    await saveNetworkPreferences(
      signedIn,
      { ...defaultNetworkPreferences(), showExplicitContent: true },
      1
    );
    const optedSuggestions = await readSuggestions();
    const optedIn = optedSuggestions.map(({ id }) => id);
    expect(optedIn).toContain(top);
    expect(optedIn).not.toContain(third);
  });
});
