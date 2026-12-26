import { afterAll, expect, test } from "bun:test";

import { redis } from "@asm/db";

import { extractTextTopicsWithSharedStatistics } from "./classify";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run shared corpus tests with bun run test --integration.");
}

const documents = "recommendation:media-terms:v1:documents";
const frequency = "recommendation:media-terms:v1:frequency";

afterAll(() => redis.disconnect());

test("records document count and term frequency for subsequent corpus reads", async () => {
  const priorCount = Number(await redis.get(documents));
  const priorFrequency = Number(
    await redis.hget(frequency, "astrophotography")
  );
  const topics = await extractTextTopicsWithSharedStatistics(
    "A rare astrophotography lens captures nebula detail"
  );
  expect(topics).toContain("astrophotography");
  expect(Number(await redis.get(documents))).toBe(priorCount + 1);
  expect(Number(await redis.hget(frequency, "astrophotography"))).toBe(
    priorFrequency + 1
  );
});

test("falls back to local statistics when Redis refuses the corpus update", async () => {
  const count = await redis.get(documents);
  await redis.acl("SETUSER", "default", "-eval");
  try {
    const topics = await extractTextTopicsWithSharedStatistics(
      "A local fallback preserves astrophotography topics"
    );
    expect(topics).toContain("astrophotography");
    expect(await redis.get(documents)).toBe(count);
  } finally {
    await redis.acl("SETUSER", "default", "+eval");
  }
});
