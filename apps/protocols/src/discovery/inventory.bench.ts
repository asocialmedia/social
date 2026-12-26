import Redis from "ioredis";

import { inventoryPost } from "./discovery-fixtures";
import { DiscoveryInventory, RedisInventoryStore } from "./discovery-inventory";
import { MemoryDiscoveryStore } from "./discovery-store";

const port = Number(process.env.ASM_BENCH_REDIS_PORT);
if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
  throw new Error("Supply an isolated local Redis port");
}
const redis = new Redis(port, "127.0.0.1");
const scope = `asm:protocols:{bench:${crypto.randomUUID()}}`;
const store = new RedisInventoryStore(redis, scope);
const inventory = new DiscoveryInventory(store, new MemoryDiscoveryStore());
const bytes = async () => {
  const stats = await redis.info("stats");
  return Number(
    stats.match(/total_net_output_bytes:(?<bytes>\d+)/)?.groups?.bytes
  );
};
try {
  for (let offset = 0; offset < 2000; offset += 50) {
    // oxlint-disable-next-line no-await-in-loop -- seed the same bounded batches as ingestion.
    await store.put(
      Array.from({ length: 50 }, (_, i) =>
        inventoryPost(offset + i, i ? "popular" : "sparse")
      ),
      Date.now()
    );
  }
  for (const scenario of ["unchanged", "incremental"]) {
    // oxlint-disable-next-line no-await-in-loop -- collect isolated transfer deltas per scenario.
    const before = await bytes();
    const samples: number[] = [];
    for (let i = 0; i < 51; i += 1) {
      if (scenario === "incremental") {
        // oxlint-disable-next-line no-await-in-loop -- model a remote write between readers.
        await store.put([inventoryPost(i, "popular")], Date.now());
      }
      const start = performance.now();
      // oxlint-disable-next-line no-await-in-loop -- independent requests must not share an in-flight read.
      const page = await inventory.read(
        "personalized",
        undefined,
        "en",
        [i % 2 ? "popular" : "sparse"],
        "all",
        false
      );
      if (page?.items.length !== 20) {
        throw new Error("Unexpected page fill");
      }
      samples.push(performance.now() - start);
    }
    const cold = samples.shift();
    samples.sort((a, b) => a - b);
    // oxlint-disable-next-line no-await-in-loop -- measure the end of each scenario.
    const transferred = (await bytes()) - before;
    console.log({
      scenario,
      cold,
      p50: samples[24],
      p95: samples[47],
      p99: samples[49],
      transferred,
      rss: process.memoryUsage().rss,
    });
  }
} finally {
  await redis.quit();
}
