import { afterAll, afterEach, describe, expect, test } from "bun:test";

import { redis } from "@asm/db";

import { GET } from "./route";

const general = "worker:heartbeat";
const search = "worker:message-search:heartbeat";

afterEach(async () => {
  await redis.del(general, search);
});

afterAll(() => redis.disconnect());

describe("health route", () => {
  test("reports both fresh worker heartbeats", async () => {
    const now = String(Date.now());
    await redis.mset(general, now, search, now);

    const response = await GET();
    expect(await response.json()).toMatchObject({
      messageSearchWorker: "healthy",
      worker: "healthy",
    });
  });

  test("reports a stale search worker without masking the general worker", async () => {
    const now = Date.now();
    await redis.mset(general, String(now), search, String(now - 30_000));

    const response = await GET();
    expect(await response.json()).toMatchObject({
      messageSearchWorker: "unhealthy",
      worker: "healthy",
    });
  });

  test("distinguishes malformed timestamps from missing heartbeats", async () => {
    await redis.set(general, "not-a-timestamp");

    const response = await GET();
    expect(await response.json()).toMatchObject({
      messageSearchWorker: "unknown",
      status: "healthy",
      worker: "unhealthy",
    });
  });
});
