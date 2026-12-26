import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { closePrisma, prisma, cacheRedis, toPrismaDateTime } from "@asm/db";

import { nativeCandidateIds } from "./native-candidates";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run native candidate tests with bun run test --integration."
  );
}

const userId = crypto.randomUUID();
const seed = crypto.randomUUID();
const gardenSeed = crypto.randomUUID();
const clock = Date.now();
const options = {
  anchor: new Date(clock + 1000).toISOString(),
  continuation: false,
  explicit: false,
  gust: false,
  mode: "personalized" as const,
  notBefore: new Date(clock - 60_000).toISOString(),
  offset: 0,
  seeds: [seed],
};
async function candidateIds(
  overrides: Partial<Parameters<typeof nativeCandidateIds>[0]> = {}
) {
  const result = await nativeCandidateIds({
    ...options,
    signal: AbortSignal.timeout(3000),
    ...overrides,
  });
  return result.rows.map(({ id }) => id);
}

const key = `rec:native-candidates:v2:{${createHash("sha256")
  .update(
    JSON.stringify([
      options.seeds,
      false,
      "personalized",
      false,
      options.notBefore.slice(0, 16),
    ])
  )
  .digest("hex")}}`;

afterAll(async () => {
  await closePrisma();
  cacheRedis.disconnect();
});

test("shares cached candidate IDs while isolating topics, policy, formats, ordering, and continuation", async () => {
  const tables = prisma.orm.public;
  await tables.Users.create({
    displayName: "Candidate fixture",
    email: `${userId}@example.test`,
    id: userId,
    username: userId,
  });
  try {
    const [newest, trending, explicit, gust, garden] =
      await tables.Posts.createAll([
        {
          content: "Newer",
          createdAt: toPrismaDateTime(new Date(clock)),
          semanticTags: [seed],
          userId,
        },
        {
          content: "Trending",
          createdAt: toPrismaDateTime(new Date(clock - 500)),
          semanticTags: [seed],
          trendingScore: 100,
          userId,
        },
        {
          content: "Explicit",
          createdAt: toPrismaDateTime(new Date(clock - 600)),
          explicitContent: true,
          semanticTags: [seed],
          userId,
        },
        {
          content: "Gust",
          createdAt: toPrismaDateTime(new Date(clock - 700)),
          isGust: true,
          semanticTags: [seed],
          userId,
        },
        {
          content: "Garden",
          createdAt: toPrismaDateTime(new Date(clock - 800)),
          semanticTags: [gardenSeed],
          userId,
        },
      ]);
    await tables.PostMedia.create({
      _type: "VIDEO",
      postId: gust.id,
      status: "READY",
      url: "",
      userId,
    });
    const head = [newest.id, trending.id];
    const concurrent = await Promise.all(
      Array.from({ length: 20 }, () => candidateIds())
    );
    expect(concurrent.every((ids) => ids.join(",") === head.join(","))).toBe(
      true
    );
    expect(await cacheRedis.pttl(`${key}:result`)).toBeGreaterThan(0);
    expect(await candidateIds({ seeds: [gardenSeed] })).toEqual([garden.id]);
    expect(await candidateIds({ explicit: true })).toEqual([
      ...head,
      explicit.id,
    ]);
    expect(await candidateIds({ gust: true })).toEqual([gust.id]);
    expect(await candidateIds({ mode: "trending" })).toEqual([
      trending.id,
      newest.id,
    ]);
    expect(await candidateIds({ served: [newest.id] })).toEqual([
      trending.id,
      newest.id,
    ]);

    const preparationScope = crypto.randomUUID();
    const past = {
      preparationScope,
      anchor: new Date(clock - 250).toISOString(),
      served: [trending.id],
    };
    expect(await candidateIds(past)).toEqual([trending.id]);
    const empty = { ...past, served: [] };
    expect(await candidateIds(empty)).toEqual([trending.id]);
    await Promise.all(
      [preparationScope, crypto.randomUUID()].map(async (scope) => {
        const controller = new AbortController();
        const reason = new Error("cancel preparation");
        const result = nativeCandidateIds(
          {
            ...options,
            preparationScope: scope,
            served: [],
            signal: controller.signal,
          },
          (_sql, params) => {
            expect(params[7]).toBe(
              scope === preparationScope ? past.anchor : options.notBefore
            );
            controller.abort(reason);
            return Promise.withResolvers<never>().promise;
          }
        );
        await expect(result).rejects.toThrow("cancel preparation");
      })
    );
    expect(await candidateIds({ ...past, anchor: options.anchor })).toEqual(
      head
    );
    expect(
      await candidateIds({
        ...past,
        anchor: options.anchor,
        seeds: [gardenSeed],
      })
    ).toEqual([garden.id]);
    expect(
      await candidateIds({
        ...past,
        anchor: options.anchor,
        served: [newest.id],
      })
    ).toEqual([trending.id, newest.id]);
    await tables.Posts.where({ id: newest.id }).updateFirst({
      moderated: true,
    });
    expect(await candidateIds()).toEqual(head);
    expect(await candidateIds({ continuation: true })).toEqual([trending.id]);
    expect(await candidateIds({ continuation: true, offset: 180 })).toEqual([]);
  } finally {
    await tables.PostMedia.where({ userId }).deleteAndCount();
    await tables.Posts.where({ userId }).deleteAndCount();
    await tables.Users.where({ id: userId }).deleteAndCount();
  }
});
