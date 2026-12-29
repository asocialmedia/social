import { expect, setSystemTime, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

import { inventoryPost } from "./discovery-fixtures";
import { DiscoveryInventory } from "./discovery-inventory";
import { MemoryDiscoveryStore } from "./discovery-store";

test("a session ends before an oversized union can evict and replay the first page", async () => {
  const posts = Array.from({ length: 45 }, (_, i) => inventoryPost(i));
  const cursors = new MemoryDiscoveryStore();
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve(posts),
      put: () => Promise.resolve(),
      invalidate: () => Promise.resolve(),
    },
    cursors
  );
  const read = (cursor?: string) =>
    inventory.read("latest", cursor, "en", ["typescript"], "all", false);
  const first = await read();
  const saved = await cursors.get(`inventory:${first?.cursor}`);
  if (!saved || !first?.cursor) {
    throw new Error("Missing cursor state");
  }
  const checkpoint = JSON.parse(saved);
  checkpoint.seen.push(
    ...Array.from({ length: 1960 }, (_, index) => `seen-${index}`)
  );
  await cursors.set(
    `inventory:${first.cursor}`,
    JSON.stringify(checkpoint),
    60_000
  );
  const last = await read(first.cursor);
  expect(last?.items).toHaveLength(20);
  expect(last?.cursor).toBeNull();
});

test("a delayed reader reconciles progress after acquiring ownership instead of replaying a completed chain", async () => {
  const posts = Array.from({ length: 20 }, (_, index) => inventoryPost(index));
  const warming = Promise.withResolvers<{
    cursor: string;
    items: ExternalPost[];
    partial: false;
  }>();
  const started = Promise.withResolvers<undefined>();
  const paused = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  let snapshots = 0;
  const positions: (string | undefined)[] = [];
  const store = {
    invalidate: () => Promise.resolve(),
    put: (arrivals: ExternalPost[]) => {
      posts.push(...arrivals);
      return Promise.resolve();
    },
    read: async () => {
      const captured = [...posts];
      snapshots += 1;
      if (snapshots === 2) {
        paused.resolve();
        await resume.promise;
      }
      return captured;
    },
  };
  const source = (_mode: string, cursor: string | undefined) => {
    positions.push(cursor);
    if (cursor === "next") {
      started.resolve();
      return warming.promise;
    }
    return Promise.resolve({
      cursor: cursor ? null : "next",
      items: cursor ? [inventoryPost(40)] : [],
      partial: false,
    });
  };
  const continuations = new MemoryDiscoveryStore();
  const first = new DiscoveryInventory(store, continuations, source);
  const second = new DiscoveryInventory(store, continuations, source);
  const head = await first.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  await started.promise;
  const delayed = second.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  await paused.promise;
  warming.resolve({
    cursor: "last",
    items: [inventoryPost(41)],
    partial: false,
  });
  await Bun.sleep(0);
  resume.resolve();
  const page = await delayed;
  expect(positions).toEqual([undefined, "next", "last"]);
  expect(new Set(page?.items.map((post) => post.id))).toEqual(
    new Set([inventoryPost(40).id, inventoryPost(41).id])
  );
  expect(page?.cursor).toBeNull();
});

test("replicas cannot start the next source page while its shared chain is already warming", async () => {
  const posts = Array.from({ length: 20 }, (_, index) => inventoryPost(index));
  const gate = Promise.withResolvers<{
    cursor: null;
    items: ExternalPost[];
    partial: false;
  }>();
  const started = Promise.withResolvers<undefined>();
  const positions: (string | undefined)[] = [];
  const store = {
    invalidate: () => Promise.resolve(),
    put: (arrivals: ExternalPost[]) => {
      posts.push(...arrivals);
      return Promise.resolve();
    },
    read: () => Promise.resolve(posts),
  };
  const source = (_mode: string, cursor: string | undefined) => {
    positions.push(cursor);
    if (cursor) {
      started.resolve();
      return gate.promise;
    }
    return Promise.resolve({ cursor: "next", items: [], partial: false });
  };
  const continuations = new MemoryDiscoveryStore();
  const first = new DiscoveryInventory(store, continuations, source, false, 10);
  const second = new DiscoveryInventory(
    store,
    continuations,
    source,
    false,
    10
  );
  const head = await first.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  await started.promise;
  const waiting = await second.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(waiting?.partial).toBe(true);
  expect(positions).toEqual([undefined, "next"]);
  gate.resolve({ cursor: null, items: [inventoryPost(40)], partial: false });
  await Bun.sleep(0);
  const resumed = await second.read(
    "personalized",
    waiting?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(resumed?.items.map((post) => post.id)).toEqual([inventoryPost(40).id]);
  expect(resumed?.cursor).toBeNull();
});

test("one coalesced refill crosses empty source pages and retains its exhausted position", async () => {
  const posts = Array.from({ length: 20 }, (_, index) => inventoryPost(index));
  const positions: (string | undefined)[] = [];
  const inventory = new DiscoveryInventory(
    {
      invalidate: () => Promise.resolve(),
      put: (arrivals) => {
        posts.push(...arrivals);
        return Promise.resolve();
      },
      read: () => Promise.resolve(posts),
    },
    new MemoryDiscoveryStore(),
    (_mode, cursor) => {
      positions.push(cursor);
      let next: string | null = "first";
      if (cursor) {
        next = cursor === "second" ? null : "second";
      }
      return Promise.resolve({
        cursor: next,
        items: cursor === "second" ? [inventoryPost(40)] : [],
        partial: false,
      });
    }
  );
  const head = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "video"
  );
  await Bun.sleep(0);
  const next = await inventory.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "video"
  );
  expect(positions).toEqual([undefined, "first", "second"]);
  expect(next?.items.map((post) => post.id)).toEqual([inventoryPost(40).id]);
  expect(next?.cursor).toBeNull();
});

test("sparse heads warm shared inventory before the viewer asks for another page", async () => {
  const pending = Promise.withResolvers<{
    cursor: null;
    items: ExternalPost[];
    partial: false;
  }>();
  const posts = Array.from({ length: 25 }, (_, index) => inventoryPost(index));
  let reads = 0;
  const store = {
    invalidate: () => Promise.resolve(),
    put: () => Promise.resolve(),
    read: () => Promise.resolve(posts),
  };
  const continuations = new MemoryDiscoveryStore();
  const source = () => {
    reads += 1;
    return pending.promise;
  };
  const first = new DiscoveryInventory(store, continuations, source);
  const second = new DiscoveryInventory(store, continuations, source);
  const pages = await Promise.all([
    first.read("personalized", undefined, "en", ["TypeScript"], "all"),
    second.read("personalized", undefined, "en", ["TypeScript"], "all"),
  ]);
  await Bun.sleep(0);
  expect(pages.every((page) => page?.items.length === 20)).toBe(true);
  expect(reads).toBe(1);
  pending.resolve({ cursor: null, items: [], partial: false });
  await Bun.sleep(0);
});

test("verified sparse arrivals return before an unresolved source refill and keep their continuation", async () => {
  const posts = Array.from({ length: 23 }, (_, index) =>
    inventoryPost(index, "TypeScript")
  );
  const pending = Promise.withResolvers<{
    cursor: null;
    items: ExternalPost[];
    partial: false;
  }>();
  const inventory = new DiscoveryInventory(
    {
      invalidate: () => Promise.resolve(),
      put: () => Promise.resolve(),
      read: () => Promise.resolve(posts),
    },
    new MemoryDiscoveryStore(),
    () => pending.promise
  );
  const head = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  const page = await Promise.race([
    inventory.read(
      "personalized",
      head?.cursor ?? undefined,
      "en",
      ["TypeScript"],
      "all"
    ),
    (async () => {
      await Bun.sleep(100);
      return "blocked" as const;
    })(),
  ]);
  expect(page).not.toBe("blocked");
  if (page && page !== "blocked") {
    expect(page.items).toHaveLength(3);
    expect(page.partial).toBe(true);
    expect(page.cursor).not.toBeNull();
    expect(
      page.items.some((post) => head?.items.some((old) => old.id === post.id))
    ).toBe(false);
  }
  pending.resolve({ cursor: null, items: [], partial: false });
});

test("completed background refills preserve their next source position across inventory instances", async () => {
  const posts = Array.from({ length: 23 }, (_, index) =>
    inventoryPost(index, "TypeScript")
  );
  const continuations = new MemoryDiscoveryStore();
  const positions: (string | undefined)[] = [];
  const source = (_mode: string, position: string | undefined) => {
    positions.push(position);
    return Promise.resolve(
      position === undefined
        ? {
            cursor: "next-page",
            items: [inventoryPost(24, "TypeScript")],
            partial: false,
          }
        : {
            cursor: null,
            items: [inventoryPost(25, "TypeScript")],
            partial: false,
          }
    );
  };
  const store = {
    invalidate: () => Promise.resolve(),
    put: (arrivals: ExternalPost[]) => {
      posts.push(...arrivals);
      return Promise.resolve();
    },
    read: () => Promise.resolve(posts),
  };
  const first = new DiscoveryInventory(store, continuations, source);
  const head = await first.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  const sparse = await first.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  await Bun.sleep(0);
  const second = new DiscoveryInventory(store, continuations, source);
  const arrival = await second.read(
    "personalized",
    sparse?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  await Bun.sleep(0);
  const last = arrival?.cursor
    ? await second.read(
        "personalized",
        arrival?.cursor ?? undefined,
        "en",
        ["TypeScript"],
        "all"
      )
    : null;
  expect(positions).toEqual([undefined, "next-page"]);
  const delivered = [
    ...(sparse?.items ?? []),
    ...(arrival?.items ?? []),
    ...(last?.items ?? []),
  ].map((post) => post.id);
  expect(delivered).toContain(inventoryPost(24, "TypeScript").id);
  expect(delivered).toContain(inventoryPost(25, "TypeScript").id);
  expect(new Set(delivered).size).toBe(delivered.length);
  expect(last?.cursor ?? null).toBeNull();
});

test("an empty inventory retains a refill that finishes after the foreground timeout, including its next cursor", async () => {
  const posts = Array.from({ length: 20 }, (_, index) =>
    inventoryPost(index, "TypeScript")
  );
  const pending = Promise.withResolvers<{
    cursor: string;
    items: ExternalPost[];
    partial: false;
  }>();
  const positions: (string | undefined)[] = [];
  const source = (_mode: string, position: string | undefined) => {
    positions.push(position);
    return position === undefined
      ? pending.promise
      : Promise.resolve({ cursor: null, items: [], partial: false });
  };
  const store = {
    invalidate: () => Promise.resolve(),
    put: (arrivals: ExternalPost[]) => {
      posts.push(...arrivals);
      return Promise.resolve();
    },
    read: () => Promise.resolve(posts),
  };
  const continuations = new MemoryDiscoveryStore();
  const first = new DiscoveryInventory(store, continuations, source, false, 10);
  const head = await first.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  const waiting = await first.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(waiting?.items).toEqual([]);
  expect(waiting?.partial).toBe(true);
  expect(waiting?.cursor).toBeTruthy();
  const arrival = inventoryPost(21, "TypeScript");
  pending.resolve({ cursor: "source-next", items: [arrival], partial: false });
  await Bun.sleep(0);
  const second = new DiscoveryInventory(
    store,
    continuations,
    source,
    false,
    10
  );
  const resumed = await second.read(
    "personalized",
    waiting?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(resumed?.items.map((item) => item.id)).toEqual([arrival.id]);
  expect(positions.filter((position) => position === undefined)).toHaveLength(
    1
  );
  await Bun.sleep(0);
  expect(resumed?.cursor).toBeNull();
  expect(positions).toEqual([undefined, "source-next"]);
});

test("a partial source response without a continuation cannot mark the inventory exhausted", async () => {
  const posts = Array.from({ length: 20 }, (_, index) =>
    inventoryPost(index, "TypeScript")
  );
  let healthy = false;
  const store = {
    invalidate: () => Promise.resolve(),
    put: (arrivals: ExternalPost[]) => {
      posts.push(...arrivals);
      return Promise.resolve();
    },
    read: () => Promise.resolve(posts),
  };
  const inventory = new DiscoveryInventory(
    store,
    new MemoryDiscoveryStore(),
    () =>
      Promise.resolve({
        cursor: null,
        items: healthy ? [inventoryPost(22, "TypeScript")] : [],
        partial: !healthy,
      })
  );
  const head = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  const outage = await inventory.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(outage?.partial).toBe(true);
  expect(outage?.cursor).toBeTruthy();
  healthy = true;
  const recovered = await inventory.read(
    "personalized",
    outage?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(recovered?.items.map((post) => post.id)).toEqual([
    inventoryPost(22, "TypeScript").id,
  ]);
  expect(recovered?.cursor).toBeNull();
});

test("a failed lease release cannot pin the in-flight refill after storage recovers", async () => {
  const posts = [inventoryPost(1, "TypeScript")];
  const continuations = new MemoryDiscoveryStore();
  const release = continuations.release.bind(continuations);
  let attempts = 0;
  continuations.release = async (key, owner) => {
    await release(key, owner);
    if (attempts === 1) {
      throw new Error("Redis release failed");
    }
  };
  const inventory = new DiscoveryInventory(
    {
      invalidate: () => Promise.resolve(),
      put: () => Promise.resolve(),
      read: () => Promise.resolve(posts),
    },
    continuations,
    () => {
      attempts += 1;
      return Promise.resolve({ cursor: null, items: [], partial: true });
    }
  );
  await inventory.read("personalized", undefined, "en", ["TypeScript"], "all");
  await Bun.sleep(0);
  await inventory.read("personalized", undefined, "en", ["TypeScript"], "all");
  await Bun.sleep(0);
  expect(attempts).toBe(2);
});

test("personalized makes space for new qualifying authors", async () => {
  const old = Array.from({ length: 25 }, (_, index) => ({
    ...inventoryPost(index, "TypeScript", 5000),
    createdAt: new Date(Date.now() - 8 * 3_600_000).toISOString(),
  }));
  const fresh = Array.from({ length: 6 }, (_, i) =>
    inventoryPost(i + 50, "TypeScript", 12)
  );
  const quiet = inventoryPost(90, "TypeScript", 0);
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([...old, ...fresh, quiet]),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore()
  );
  const page = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(page?.items).toHaveLength(20);
  expect(page?.items.filter((post) => fresh.includes(post))).toHaveLength(5);
});

test("permuting the same interests preserves the continuation while replacing an interest invalidates it", async () => {
  const posts = Array.from({ length: 45 }, (_, i) => inventoryPost(i));
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve(posts),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore()
  );
  const first = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["typescript", "software"],
    "all"
  );
  expect(first?.cursor).toBeTruthy();
  const next = await inventory.read(
    "personalized",
    first?.cursor ?? undefined,
    "en",
    ["software", "typescript"],
    "all"
  );
  expect(next?.items).toHaveLength(20);
  expect(
    next?.items.some((item) =>
      first?.items.some((previous) => previous.id === item.id)
    )
  ).toBe(false);
  expect(
    await inventory.read(
      "personalized",
      first?.cursor ?? undefined,
      "en",
      ["software", "other"],
      "all"
    )
  ).toBeNull();
});

test("Trending fills with qualified engagement while Latest keeps quiet recent posts", async () => {
  const fresh = Array.from({ length: 20 }, (_, i) =>
    inventoryPost(i, "TypeScript", i < 5 ? 0 : 10)
  );
  const popularCreatedAt = new Date(Date.now() - 3_600_000).toISOString();
  const popular = Array.from({ length: 20 }, (_, i) => ({
    ...inventoryPost(i + 20, "TypeScript", 5000),
    createdAt: popularCreatedAt,
  }));
  const ad = {
    ...inventoryPost(42, "TypeScript", 500_000),
    text: "TypeScript books. DM to order",
  };
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([ad, ...fresh, ...popular]),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore()
  );
  const trending = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  const latest = await inventory.read(
    "latest",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(trending?.items.map((item) => item.id)).toEqual(
    popular.map((item) => item.id)
  );
  expect(latest?.items.map((item) => item.id)).toEqual(
    fresh.map((item) => item.id)
  );
});

test("unscoped discovery preserves the public engagement floor in all modes", async () => {
  const quiet = inventoryPost(1, "news", 0);
  const early = {
    ...inventoryPost(3, "news", 4),
    countersObservedAt: Date.now(),
  };
  const popular = inventoryPost(2, "news", 100);
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([popular, early, quiet]),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore()
  );
  const read = (mode: "latest" | "trending" | "personalized") =>
    inventory.read(mode, undefined, "en", [], "all");
  const [latest, trending, personalized] = await Promise.all([
    read("latest"),
    read("trending"),
    read("personalized"),
  ]);
  expect(latest?.items).toEqual([popular]);
  expect(trending?.items).toEqual([popular]);
  expect(personalized?.items).toEqual([popular]);
  const scoped = await inventory.read(
    "trending",
    undefined,
    "en",
    ["news"],
    "all"
  );
  expect(scoped?.items).toContainEqual(early);
});

test("a full source page duplicating local Trending inventory does not stop replenishment", async () => {
  const local = Array.from({ length: 20 }, (_, i) => inventoryPost(i));
  const additions = Array.from({ length: 20 }, (_, i) =>
    inventoryPost(30 + i, "TypeScript", 120)
  );
  const positions: (string | undefined)[] = [];
  const published = new Map(local.map((p) => [p.id, p]));
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([...published.values()]),
      put: (items) => {
        for (const item of items) {
          published.set(item.id, item);
        }
        return Promise.resolve();
      },
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore(),
    (_, cursor) => {
      positions.push(cursor);
      return Promise.resolve({
        items: cursor ? additions : local,
        cursor: cursor ? "end" : "next",
        partial: false,
      });
    }
  );
  const first = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  await Bun.sleep(0);
  expect(positions).toEqual([undefined, "next"]);
  expect(published.size).toBe(40);
  const second = await inventory.read(
    "trending",
    first?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all",
    false
  );
  expect(second?.items.map((item) => item.id)).toEqual(
    additions.map((item) => item.id)
  );
});

test("a small Trending head can include a fast refill without replaying the seed or leaking quiet posts", async () => {
  const seed = inventoryPost(1);
  const additional = inventoryPost(2, "TypeScript", 200);
  const published = new Map([[seed.id, seed]]);
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([...published.values()]),
      put: (items) => {
        for (const item of items) {
          published.set(item.id, item);
        }
        return Promise.resolve();
      },
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore(),
    () =>
      Promise.resolve({
        items: [
          seed,
          additional,
          inventoryPost(3, "TypeScript", 0),
          inventoryPost(4, "gardening", 100),
        ],
        cursor: null,
        partial: false,
      })
  );
  const head = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(head?.items).toEqual([additional, seed]);
  expect(head?.cursor).toBeNull();
});

test.each([1, 20])(
  "a refill with %i local posts returns only committed revisions",
  async (count) => {
    const seeds = Array.from({ length: count }, (_, i) => inventoryPost(i));
    const deleted = inventoryPost(30);
    const stale = inventoryPost(31);
    const current = { ...stale, revision: "updated" };
    const changedTopic = inventoryPost(32);
    let rows = seeds;
    const inventory = new DiscoveryInventory(
      {
        read: (ids) =>
          Promise.resolve(rows.filter((post) => !ids || ids.includes(post.id))),
        put: () => {
          // The seeds and one arrival were deleted while the source was in flight.
          rows = [current, inventoryPost(32, "gardening")];
          return Promise.resolve();
        },
        invalidate: async () => {},
      },
      new MemoryDiscoveryStore(),
      () =>
        Promise.resolve({
          cursor: null,
          items: [deleted, stale, changedTopic],
          partial: false,
        })
    );
    const head =
      count === 20
        ? await inventory.read(
            "trending",
            undefined,
            "en",
            ["TypeScript"],
            "all",
            false
          )
        : null;
    if (count === 20) {
      expect(head?.cursor).toBeString();
    }
    const page = await inventory.read(
      "trending",
      head?.cursor ?? undefined,
      "en",
      ["TypeScript"],
      "all"
    );
    expect(page?.items).toEqual([current]);
  }
);

test("a slow sparse Trending refill keeps its local results and remains retryable", async () => {
  const seed = inventoryPost(1);
  const pending = Promise.withResolvers<{
    items: ExternalPost[];
    cursor: null;
    partial: false;
  }>();
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([seed]),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore(),
    () => pending.promise,
    false,
    10
  );
  const head = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(head?.items).toEqual([seed]);
  expect(head?.cursor).toBeString();
  expect(head?.partial).toBe(true);
  pending.resolve({ items: [], cursor: null, partial: false });
});

test("a deep historical inventory still warms the recent Trending pool", async () => {
  const history = Array.from({ length: 45 }, (_, index) => ({
    ...inventoryPost(index),
    createdAt: new Date(Date.now() - 20 * 86_400_000).toISOString(),
  }));
  let reads = 0;
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve(history),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore(),
    () => {
      reads += 1;
      return Promise.resolve({ items: [], cursor: null, partial: false });
    }
  );
  await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all",
    false
  );
  expect(reads).toBe(0);
  const head = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  await Bun.sleep(0);
  expect(head?.items).toHaveLength(20);
  expect(reads).toBe(1);
});

test("Trending replenishes a single-author burst and spreads later pages without losing posts", async () => {
  const { author } = inventoryPost(1);
  const burst = Array.from({ length: 46 }, (_, i) => ({
    ...inventoryPost(i, "TypeScript", 800),
    author,
    id: `at://${author.id}/app.bsky.feed.post/burst${i}`,
  }));
  const others = Array.from({ length: 30 }, (_, i) =>
    inventoryPost(100 + i, "TypeScript", 250)
  );
  const store = [...burst];
  let reads = 0;
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([...store]),
      put: (posts) => {
        store.push(...posts);
        return Promise.resolve();
      },
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore(),
    () => {
      reads += 1;
      return Promise.resolve({ items: others, cursor: null, partial: false });
    }
  );
  const head = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  await Bun.sleep(0);
  expect(reads).toBe(1);
  const page = await inventory.read(
    "trending",
    head?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(page?.items).toHaveLength(20);
  expect(
    new Set(page?.items.map((item) => item.author.id)).size
  ).toBeGreaterThanOrEqual(19);
  const seen = new Set(head?.items.map((item) => item.id));
  expect(page?.items.some((item) => seen.has(item.id))).toBe(false);
});

test("Bluesky Trending favors direct interests over keyword piles and incidental preview mentions", async () => {
  const tagged = inventoryPost(1);
  const stuffed = {
    ...inventoryPost(2),
    tags: ["TypeScript", ...Array.from({ length: 25 }, (_, i) => `tag${i}`)],
  };
  const facetStuffed = {
    ...inventoryPost(4, "TypeScript", 30),
    tags: [],
    facets: { tags: stuffed.tags, links: [], mentions: [] },
  };
  const preview = {
    ...inventoryPost(3, "unrelated"),
    externalLink: {
      title: "TypeScript",
      description: "",
      url: "https://example.org",
    },
  };
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([stuffed, facetStuffed, preview, tagged]),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore()
  );
  const page = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(page?.items[0]?.id).toBe(tagged.id);
  expect(page?.items).toHaveLength(4);
});

test("a partially filled Trending continuation uses available top-ups, retaining the source position", async () => {
  const local = Array.from({ length: 23 }, (_, i) => inventoryPost(i));
  const next = Array.from({ length: 20 }, (_, i) => inventoryPost(100 + i));
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve(local),
      put: (items) => {
        local.push(...items);
        return Promise.resolve();
      },
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore(),
    () => Promise.resolve({ items: next, cursor: "deeper", partial: false })
  );
  const first = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all",
    false
  );
  const page = await inventory.read(
    "trending",
    first?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(page?.items).toHaveLength(20);
  expect(page?.cursor).toBeTruthy();
  expect(
    page?.items.some((post) =>
      first?.items.some((other) => post.id === other.id)
    )
  ).toBe(false);
});

test("a saturated Trending head lets competitive new authors through without losing the tail", async () => {
  const established = Array.from({ length: 20 }, (_, i) => ({
    ...inventoryPost(i, "TypeScript", 80),
    createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  }));
  const rising = Array.from({ length: 4 }, (_, i) =>
    inventoryPost(30 + i, "TypeScript", 20)
  );
  const rows = [...established, ...rising, inventoryPost(50, "TypeScript", 0)];
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve(rows),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore()
  );
  const head = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(head?.items.slice(0, 17)).toEqual(established.slice(0, 17));
  expect(head?.items.slice(17)).toEqual(rising.slice(0, 3));
  const tail = await inventory.read(
    "trending",
    head?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(new Set([...(head?.items ?? []), ...(tail?.items ?? [])])).toEqual(
    new Set([...established, ...rising])
  );
});

test.each(["personalized", "trending", "latest"] as const)(
  "expanded %s heads reserve a local window once and never replay it",
  async (mode) => {
    const posts = Array.from({ length: 70 }, (_, i) => inventoryPost(i));
    const inventory = new DiscoveryInventory(
      {
        put: () => Promise.resolve(),
        invalidate: () => Promise.resolve(),
        read: () => Promise.resolve(posts),
      },
      new MemoryDiscoveryStore()
    );
    const read = (cursor?: string, expanded = true) =>
      inventory.read(
        mode,
        cursor,
        "en",
        ["typescript"],
        "all",
        false,
        expanded
      );
    const head = await read();
    const regular = await read(undefined, false);
    const size = mode === "latest" ? 20 : 40;
    expect(head?.items).toHaveLength(size);
    expect(regular?.items).toHaveLength(20);
    expect(head?.items.slice(0, 20)).toEqual(regular?.items);
    expect(head?.cursor).toBeTruthy();
    const next = await read(head?.cursor ?? undefined);
    expect(next?.items).toHaveLength(20);
    const ids = [...(head?.items ?? []), ...(next?.items ?? [])].map(
      (item) => item.id
    );
    expect(new Set(ids).size).toBe(size + 20);
  }
);

test("a cached candidate loses rising eligibility when its counters expire", async () => {
  const now = Date.now();
  const post = { ...inventoryPost(1, "news", 3), countersObservedAt: now };
  const inventory = new DiscoveryInventory(
    {
      read: () => Promise.resolve([post]),
      put: async () => {},
      invalidate: async () => {},
    },
    new MemoryDiscoveryStore()
  );
  const read = () =>
    inventory.read("trending", undefined, "en", ["news"], "all", false);
  try {
    const first = await read();
    expect(first?.items).toEqual([post]);
    setSystemTime(now + 16 * 60_000);
    const stale = await read();
    expect(stale?.items ?? []).toEqual([]);
  } finally {
    setSystemTime();
  }
});
