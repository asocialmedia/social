import { expect, test } from "bun:test";
import { once } from "node:events";

import { rankingKeys } from "@asm/protocols/discovery";
import Redis from "ioredis";

import { createRankingWorker } from "./ranking-worker";

const url = process.env.PROTOCOLS_TEST_REDIS_URL;
if (process.env.ASM_TEST_CONTAINERS !== "1" || !url) {
  throw new Error("Run with integration containers");
}

test("rank workers consume once and refuse to publish after their lease is replaced", async () => {
  const client = new Redis(url, { maxRetriesPerRequest: 1 });
  await once(client, "ready");
  const errors: string[] = [];
  const workers = Array.from({ length: 2 }, () =>
    createRankingWorker(
      client,
      () => true,
      () => errors.push("offline")
    )
  );
  const id = "1".repeat(64);
  const key = rankingKeys.prefix + id;
  const payload = JSON.stringify({
    config: { pageSize: 3, maxConsecutivePerAuthor: 1 },
    rows: [
      [0, [], []],
      [0, [], []],
      [1, [], []],
    ],
  });
  const enqueue = (lease: string) =>
    client.rpush(rankingKeys.waiting, JSON.stringify([id, lease, payload]));
  try {
    await client.set(key, "owner", "EX", 10);
    await enqueue("expired");
    const refresh = setInterval(() => {
      for (const worker of workers) {
        worker.refresh();
      }
    }, 25);
    try {
      await Bun.sleep(180);
      expect(await client.get(key)).toBe("owner");
      await enqueue("owner");
      await Bun.sleep(200);
      expect(await client.get(key)).toBe("[0,2,1]");
      expect(await client.llen(rankingKeys.waiting)).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      clearInterval(refresh);
    }
  } finally {
    for (const worker of workers) {
      worker.close();
    }
    await client.del(key, rankingKeys.ready);
    client.disconnect();
  }
});
