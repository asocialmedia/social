import { expect, test } from "bun:test";

import { closeQueueConnections, getQueue } from "./queue";
import {
  getCacheRedisClient,
  getRedisClient,
  getStateRedisClient,
} from "./src/redis";

test("the same key can hold independent queue, state and cache values", async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Run with disposable test Redis");
  }
  const state = process.env.REDIS_STATE_URL;
  const cache = process.env.REDIS_CACHE_URL;
  const key = `test:roles:${crypto.randomUUID()}`;
  const url = new URL(process.env.REDIS_URL ?? "");
  const clients = [getRedisClient()];
  try {
    delete process.env.REDIS_STATE_URL;
    delete process.env.REDIS_CACHE_URL;
    expect(getStateRedisClient()).toBe(clients[0]);
    expect(getCacheRedisClient()).toBe(clients[0]);
    url.pathname = "/13";
    process.env.REDIS_STATE_URL = url.href;
    url.pathname = "/14";
    process.env.REDIS_CACHE_URL = url.href;
    clients.push(getStateRedisClient(), getCacheRedisClient());
    await Promise.all(
      clients.map((client, index) => client.set(key, String(index), "EX", 30))
    );
    expect(await Promise.all(clients.map((client) => client.get(key)))).toEqual(
      ["0", "1", "2"]
    );
  } finally {
    if (state === undefined) {
      delete process.env.REDIS_STATE_URL;
    } else {
      process.env.REDIS_STATE_URL = state;
    }
    if (cache === undefined) {
      delete process.env.REDIS_CACHE_URL;
    } else {
      process.env.REDIS_CACHE_URL = cache;
    }
    for (const client of clients) {
      client.disconnect();
    }
  }
});

test("maintenance schedulers bound cleanup without changing other queues", async () => {
  try {
    for (const name of ["chat-lifecycle", "chat-exports", "maintenance"]) {
      const opts = getQueue(name).defaultJobOptions;
      expect(opts.removeOnComplete).toEqual({
        age: name === "maintenance" ? 86_400 : 3600,
        limit: 250,
      });
      expect(opts.removeOnFail).toEqual({ age: 604_800, limit: 250 });
    }
    expect(
      getQueue("notifications").defaultJobOptions.removeOnComplete
    ).toBeUndefined();
  } finally {
    await closeQueueConnections();
  }
});
