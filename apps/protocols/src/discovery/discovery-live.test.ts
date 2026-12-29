import { expect, test } from "bun:test";

import { ProtocolError } from "@asm/protocols/contracts";

import { inventoryPost } from "./discovery-fixtures";
import { createDiscoveryLive } from "./discovery-live";
import { MemoryDiscoveryStore } from "./discovery-store";

const watch = { locale: "en", mode: "latest", topics: [] };

test("the shared latest pool refreshes on a steady cadence regardless of invalidation traffic", async () => {
  let now = 0;
  let reads = 0;
  const live = createDiscoveryLive({
    now: () => now,
    publish: () => Promise.resolve(),
    read: () => {
      reads += 1;
      return Promise.resolve({ cursor: null, items: [], partial: false });
    },
    store: new MemoryDiscoveryStore(),
  });
  live.watch({ ...watch, locale: "all" });
  await live.tick();
  live.invalidate();
  now = 59_999;
  await live.tick();
  expect(reads).toBe(1);
  now = 60_000;
  await live.tick();
  expect(reads).toBe(2);
});

test("stream invalidations respect source backoff after a failed refresh", async () => {
  let now = 0;
  let reads = 0;
  const live = createDiscoveryLive({
    now: () => now,
    publish: () => Promise.resolve(),
    read: () => {
      reads += 1;
      return Promise.reject(new ProtocolError("rate_limited", "Cooldown", 45));
    },
    store: new MemoryDiscoveryStore(),
  });
  live.watch(watch);
  await live.tick();
  live.invalidate();
  now = 44_999;
  await live.tick();
  expect(reads).toBe(1);
  now = 45_000;
  await live.tick();
  expect(reads).toBe(2);
});

test("safe and opt-in viewers refresh separate pools and renew only their own policy", async () => {
  let now = 1_000_000;
  const policies: boolean[] = [];
  const live = createDiscoveryLive({
    now: () => now,
    publish: () => Promise.resolve(),
    read: (scope) => {
      policies.push(scope.explicit);
      return Promise.resolve({ cursor: null, items: [], partial: false });
    },
    store: new MemoryDiscoveryStore(),
  });
  live.watch(watch);
  live.watch({ ...watch, explicit: true });
  await live.tick();
  expect(policies).toEqual([false, true]);
  now += 6 * 24 * 60 * 60_000;
  live.watch({ explicit: true, locale: "en", renew: true, topics: [] });
  now += 2 * 24 * 60 * 60_000;
  await live.tick();
  expect(policies).toEqual([false, true, true]);
  live.stop();
});

test("busy refreshed scopes cannot starve older waiting interests", async () => {
  let now = 1_000_000;
  const read: string[] = [];
  const live = createDiscoveryLive({
    now: () => now,
    publish: () => Promise.resolve(),
    read: (scope) => {
      read.push(scope.topics[0] ?? "");
      return Promise.resolve({ cursor: null, items: [], partial: false });
    },
    store: new MemoryDiscoveryStore(),
  });
  for (const topic of ["anime", "software", "gardening", "science", "music"]) {
    live.watch({ ...watch, topics: [topic] });
  }
  await live.tick();
  now += 21_000;
  live.invalidate();
  now += 2100;
  await live.tick();
  await live.tick();
  expect(read.slice(0, 5)).toEqual([
    "anime",
    "software",
    "gardening",
    "science",
    "music",
  ]);
  live.stop();
});

test("viewers share reconciliation and unchanged heads do not emit events", async () => {
  let now = 1_000_000;
  let reads = 0;
  const events: string[] = [];
  const store = new MemoryDiscoveryStore();
  const live = createDiscoveryLive({
    now: () => now,
    publish: (_channel, message) => {
      events.push(message);
      return Promise.resolve();
    },
    read: () => {
      reads += 1;
      return Promise.resolve({ cursor: null, items: [], partial: false });
    },
    store,
  });
  for (let i = 0; i < 1000; i += 1) {
    live.watch(watch);
  }
  await Promise.all([live.tick(), live.tick()]);
  expect(reads).toBe(1);
  expect(events).toHaveLength(1);
  now += 21_000;
  await live.tick();
  expect(reads).toBe(2);
  expect(events).toHaveLength(1);
  now += 7 * 24 * 60 * 60_000 + 1;
  await live.tick();
  expect(reads).toBe(2);
  live.stop();
});

test("Jetstream wakes active pools and replica leases prevent duplicate concurrent reads", async () => {
  let now = 1_000_000;
  const pending = Promise.withResolvers<{
    cursor: null;
    items: [];
    partial: false;
  }>();
  let reads = 0;
  const store = new MemoryDiscoveryStore();
  const options = {
    now: () => now,
    publish: () => Promise.resolve(),
    read: () => {
      reads += 1;
      return pending.promise;
    },
    store,
  };
  const first = createDiscoveryLive(options);
  const second = createDiscoveryLive(options);
  first.watch(watch);
  second.watch(watch);
  const loading = Promise.all([first.tick(), second.tick()]);
  await Bun.sleep(1);
  expect(reads).toBe(1);
  pending.resolve({ cursor: null, items: [], partial: false });
  await loading;
  now += 6000;
  first.invalidate();
  now += 2001;
  await first.tick();
  expect(reads).toBe(2);
  first.stop();
  second.stop();
});

test("shared interest cohorts stay warm without viewers and survive a coordinator restart", async () => {
  let now = 1_000_000;
  const store = new MemoryDiscoveryStore();
  let reads = 0;
  const options = {
    now: () => now,
    publish: () => Promise.resolve(),
    read: () => {
      reads += 1;
      return Promise.resolve({ cursor: null, items: [], partial: false });
    },
    store,
  };
  const first = createDiscoveryLive(options);
  first.watch({ ...watch, mode: "personalized", topics: ["software"] });
  await first.tick();
  now += 6 * 24 * 60 * 60_000;
  await first.tick();
  expect(reads).toBe(2);
  first.stop();
  const replacement = createDiscoveryLive(options);
  now += 21_000;
  await replacement.tick();
  expect(reads).toBe(3);
  replacement.stop();
});

test("committed arrivals wake matching watches once without upstream reads or leaking identifiers", async () => {
  const messages: string[] = [];
  const reads: string[][] = [];
  const post = inventoryPost(1, "TypeScript", 0);
  const live = createDiscoveryLive({
    store: new MemoryDiscoveryStore(),
    inventory: {
      read: (ids = []) => {
        reads.push(ids);
        return Promise.resolve([post]);
      },
    },
    publish: (_channel, message) => {
      messages.push(message);
      return Promise.resolve();
    },
    read: () => Promise.reject(new Error("unexpected upstream read")),
  });
  live.watch({ ...watch, topics: ["TypeScript"] });
  live.watch({ ...watch, topics: ["TypeScript", "art"] });
  live.watch({ ...watch, topics: ["TypeScript"], locale: "fr" });
  live.watch({ ...watch, topics: ["TypeScript"], mode: "trending" });
  live.watch({ ...watch, topics: ["gardening"], mode: "personalized" });
  live.inventoryChanged([]);
  live.inventoryChanged(["invalid"]);
  live.inventoryChanged([post.id]);
  live.inventoryChanged([post.id]);
  await Bun.sleep(1650);
  live.stop();
  expect(reads).toEqual([[post.id]]);
  expect(messages.map((message) => JSON.parse(message))).toEqual([
    { source: "bluesky", locale: "en", mode: "latest" },
  ]);
});

test("an active partial head with usable posts stays ahead of background videos without starving them", async () => {
  let now = 100_000;
  const reads: string[] = [];
  const live = createDiscoveryLive({
    now: () => now,
    store: new MemoryDiscoveryStore(),
    publish: () => Promise.resolve(),
    read: (scope) => {
      reads.push(scope.topics[0] ?? "");
      return Promise.resolve({
        cursor: null,
        items: [inventoryPost(1)],
        partial: true,
      });
    },
  });
  for (const topic of ["art", "travel", "books"]) {
    live.watch({ ...watch, content: "video", topics: [topic] });
  }
  live.watch({ ...watch, topics: ["music"] });
  await live.tick();
  expect(reads).toEqual(["art", "music"]);
  await live.tick();
  now += 12_000;
  await live.tick();
  expect(reads).toEqual(["art", "music", "travel", "books", "music"]);
  live.stop();
});
