import { afterAll, expect, test } from "bun:test";

import { redis } from "@asm/db";

import { readServedIds, recordServedIds, servedSetKey } from "./served-set";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run served set tests with bun run test --integration.");
}

const surface = "post:personalized";

afterAll(() => {
  redis.disconnect();
});

test("stored served IDs are scoped to a viewer and surface and expire in Redis", async () => {
  const viewer = crypto.randomUUID();
  await recordServedIds(viewer, surface, ["one", "two"]);
  expect(await readServedIds(viewer, surface)).toEqual(["one", "two"]);
  expect(await readServedIds(viewer, "gust:personalized")).toEqual([]);
  expect(await readServedIds(crypto.randomUUID(), surface)).toEqual([]);
  const ttl = await redis.ttl(servedSetKey(viewer, surface));
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(7 * 24 * 60 * 60);
});

test("repeat IDs are deduplicated and older history is trimmed", async () => {
  const viewer = crypto.randomUUID();
  await recordServedIds(viewer, surface, ["one"]);
  await recordServedIds(viewer, surface, ["one", "two"]);
  expect(await readServedIds(viewer, surface)).toEqual(["one", "two"]);
  const ids = Array.from(
    { length: 2001 },
    (_, index) => `z-${String(index).padStart(4, "0")}`
  );
  await recordServedIds(viewer, surface, ids);
  expect(await readServedIds(viewer, surface)).toEqual(ids.slice(1));
  expect(await readServedIds(viewer, surface, 2)).toEqual(ids.slice(-2));
});

test("guests and empty pages write no Redis history", async () => {
  const viewer = crypto.randomUUID();
  await recordServedIds("", surface, ["one"]);
  await recordServedIds(viewer, surface, []);
  expect(
    await redis.exists(servedSetKey("", surface), servedSetKey(viewer, surface))
  ).toBe(0);
  expect(await readServedIds("", surface)).toEqual([]);
});
