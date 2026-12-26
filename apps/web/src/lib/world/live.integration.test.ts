import { expect, test } from "bun:test";

import { redis } from "@asm/db";

import { announceInventory, createWorldWatcher } from "./live";

test("concurrent stream heartbeats share one inventory refresh", async () => {
  let calls = 0;
  const watch = createWorldWatcher(async () => {
    calls += 1;
    await Promise.resolve();
  });
  for (let i = 0; i < 100; i += 1) {
    watch();
  }
  await Bun.sleep(5);
  watch();
  expect(calls).toBe(1);
});
test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "Redis announces a changed inventory once across replicas",
  async () => {
    const prefix = `asm:test:world:${crypto.randomUUID()}`;
    try {
      const results = await Promise.all([
        announceInventory(["a", "b"], prefix),
        announceInventory(["b", "a"], prefix),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await announceInventory([], prefix)).toBe(false);
      expect(await announceInventory(["a", "b", "c"], prefix)).toBe(true);
    } finally {
      await redis.del(prefix);
    }
  }
);
