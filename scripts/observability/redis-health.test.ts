import { expect, test } from "bun:test";

import { checkRedis } from "./redis-health";

test("durable Redis alerts on pressure, failed writes, backlog and missing cleanup", () => {
  const info = {
    maxmemory_policy: "noeviction",
    maxmemory: "100",
    used_memory: "79",
    aof_enabled: "1",
    aof_last_write_status: "ok",
    aof_last_bgrewrite_status: "ok",
    rdb_last_bgsave_status: "ok",
  };
  expect(checkRedis("state", info, {})).toEqual([]);
  expect(
    checkRedis(
      "queues",
      { ...info, used_memory: "90", aof_last_write_status: "err" },
      {
        "chat-exports": {
          wait: 999,
          active: 0,
          prioritized: 2,
          delayed: 0,
          completed: 901,
        },
      }
    )
  ).toEqual([
    "memory",
    "persistence",
    "chat-exports-backlog",
    "chat-exports-retention",
  ]);
});
test("LFU and no persistence are allowed only for cache", () => {
  const info = {
    maxmemory_policy: "allkeys-lfu",
    maxmemory: "100",
    used_memory: "99",
    aof_enabled: "0",
  };
  expect(checkRedis("cache", info, {})).toEqual([]);
  expect(checkRedis("state", info, {})).toContain("eviction-policy");
});

test("media admission alerts match the feed's age and depth thresholds", () => {
  const depth = {
    wait: 120,
    active: 2,
    delayed: 0,
    prioritized: 0,
    completed: 0,
  };
  const alerts = (wait: number, age: number) =>
    checkRedis(
      "queues",
      {},
      { "external-media-safety": { ...depth, wait } },
      age
    );
  expect(alerts(120, 119999)).not.toContain("media-safety-admission");
  expect(alerts(120, 120000)).toContain("media-safety-admission");
  expect(alerts(400, 1000)).toContain("media-safety-admission");
});
