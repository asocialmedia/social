import { expect, test } from "bun:test";

import { cacheRedis } from "@asm/db";
import { createRedisReadStore } from "@asm/protocols/discovery";

import { createReader } from "./feed";
import { worldPage } from "./pages";

function expectLocalRedis() {
  const url = process.env.REDIS_URL;
  if (!url || (process.env.REDIS_CACHE_URL ?? url) !== url) {
    throw new Error(
      "World tests require the disposable Redis endpoint for cache reads and writes"
    );
  }
  const { hostname } = new URL(url);
  expect(["localhost", "127.0.0.1", "[::1]"]).toContain(hostname);
}

const enabled =
  process.env.ASM_TEST_CONTAINERS === "1" &&
  process.env.ASM_WORLD_OUTAGE === "1";
test.skipIf(!enabled)(
  "ten minutes of failed publisher reads retain a usable edition on a cold replica",
  async () => {
    expectLocalRedis();
    const issued = Date.now() - 60_000;
    const run = crypto.randomUUID();
    let available = true;
    let attempts = 0;
    const source = "bbc";
    const request = () => {
      attempts += 1;
      if (!available) {
        return new Response(null, { status: 503 });
      }
      const items = Array.from({ length: 64 }, (_, i) => {
        const name = attempts === 1 ? "initial" : "recovery";
        const time = name === "initial" ? issued : Date.now() - 1000;
        return `<item><title>Science dispatch ${name} ${
          i
        }</title><link>https://example.org/${run}/${name}/${
          i
        }</link><pubDate>${new Date(
          time - i * 1000
        ).toUTCString()}</pubDate></item>`;
      });
      return new Response(`<rss><channel>${items.join("")}</channel></rss>`, {
        headers: { "cache-control": "max-age=180" },
      });
    };
    const store = createRedisReadStore(cacheRedis);
    const reader = createReader(request, store);
    const start = await reader(source);
    expect(start.stories).toHaveLength(64);
    const initial = new Set(start.stories.map((item) => item.key));
    const began = performance.now();
    available = false;
    const timings: number[] = [];
    const failures = new Set<number>();
    let read = reader;
    for (let index = 0; index < 60; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- Sample one uninterrupted ten-minute wall-clock interval.
      await Bun.sleep(
        Math.max(0, began + index * 10_000 + index * 25 - performance.now())
      );
      if (index === 25) {
        read = createReader(request, store);
      }
      const at = performance.now();
      // oxlint-disable-next-line no-await-in-loop -- A replica can read only the edition present at this instant.
      const edition = await read(source);
      failures.add(edition.failures);
      expect(edition.checked).toBe(start.checked);
      expect(edition.stories).toHaveLength(64);
      // oxlint-disable-next-line no-await-in-loop -- Each sample must finish before measuring the next interval.
      const page = await worldPage(
        edition.stories,
        { viewer: "", source, home: false, query: "", sort: "Latest" },
        null
      );
      const keys = page?.stories.map((item) => item.key) ?? [];
      expect(keys).toHaveLength(18);
      expect(new Set(keys).size).toBe(18);
      expect(keys.every((key) => initial.has(key))).toBe(true);
      timings.push(performance.now() - at);
      if (index % 6 === 0) {
        console.log(
          JSON.stringify({
            event: "outage_sample",
            index,
            attempts,
            failures: edition.failures,
          })
        );
      }
    }
    expect(attempts).toBeGreaterThan(1);
    expect(failures.has(1)).toBe(true);
    await Bun.sleep(Math.max(0, began + 600_000 - performance.now()));
    available = true;
    const current = read.current(source);
    if (current && current.refresh > Date.now()) {
      await Bun.sleep(Math.min(15_000, current.refresh - Date.now() + 25));
    }
    const recovered = await read(source);
    expect(recovered.failures).toBe(0);
    expect(recovered.checked).toBeGreaterThan(start.checked);
    expect(recovered.stories.some((story) => !initial.has(story.key))).toBe(
      true
    );
    const sorted = timings.toSorted((a, b) => a - b);
    console.log(
      JSON.stringify({
        event: "outage_result",
        attempts,
        samples: sorted.length,
        p50: sorted[29],
        p95: sorted[56],
        max: sorted.at(-1),
        elapsedMs: performance.now() - began,
      })
    );
  },
  660_000
);

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "cold replicas coalesce repairs after eviction and corrupt JSON in Redis",
  async () => {
    expectLocalRedis();
    const store = createRedisReadStore(cacheRedis);
    const section = `https://example.org/${crypto.randomUUID()}`;
    let key = "";
    const captured = {
      ...store,
      get: (address: string) => {
        key = address;
        return store.get(address);
      },
    };
    let requests = 0;
    const upstream = async () => {
      requests += 1;
      await Bun.sleep(50);
      return new Response(
        `<rss><channel><item><title>Update ${requests}</title><link>${section}</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`
      );
    };
    const fresh = () =>
      createReader(upstream, captured)("bbc", undefined, section);
    const initial = await fresh();
    expect(key.endsWith(section)).toBe(true);
    expect(initial.stories[0].title).toBe("Update 1");
    expect(await cacheRedis.del(`${key}:result`)).toBe(1);
    const replicas = () => Promise.all(Array.from({ length: 6 }, fresh));
    const afterLoss = await replicas();
    expect(requests).toBe(2);
    expect(
      afterLoss.every((issue) => issue.stories[0]?.title === "Update 2")
    ).toBe(true);
    await cacheRedis.set(
      `${key}:result`,
      JSON.stringify({ ...initial, stories: null }),
      "PX",
      10_000
    );
    const repaired = await replicas();
    expect(requests).toBe(3);
    expect(
      repaired.every((issue) => issue.stories[0]?.title === "Update 3")
    ).toBe(true);
    expect(await cacheRedis.exists(`${key}:lease`)).toBe(0);
  }
);
