import { expect, mock, test } from "bun:test";

const entries = new Map<string, string>();
const commit = mock((key: string, value: string) => {
  entries.set(key, value);
});
mock.module("@asm/db", () => ({
  redis: {
    get: (key: string) => Promise.resolve(entries.get(key) ?? null),
    set: (key: string, value: string) => {
      if (entries.has(key)) {
        return Promise.resolve(null);
      }
      entries.set(key, value);
      return Promise.resolve("OK");
    },
    eval: (_script: string, count: number, key: string, ...args: string[]) => {
      const owner = args[count - 1];
      if (entries.get(key) !== owner) {
        return Promise.resolve(0);
      }
      if (count === 2) {
        commit(args[0], args[2]);
      }
      entries.delete(key);
      return Promise.resolve(1);
    },
  },
}));
mock.module("./rate-limiter", () => ({
  checkRateLimit: () => Promise.resolve(true),
}));
let itemsOffline = false;
let offline = false;
const ids = Array.from({ length: 12 }, (_, i) => i + 1);
const get = mock((path: string) => ({
  json: () => {
    if (offline) {
      return Promise.reject(new Error("ECONNRESET"));
    }
    if (path === "topstories.json") {
      return Promise.resolve(ids);
    }
    if (itemsOffline || path === "item/2.json") {
      return Promise.reject(new Error("ECONNRESET"));
    }
    if (path === "item/500.json") {
      return Promise.resolve(null);
    }
    const id = Number(path.slice(5, -5));
    return Promise.resolve({
      by: "alice",
      id,
      time: 100,
      title: `Test ${id}`,
      score: id,
      type: "story",
    });
  },
}));
mock.module("ky", () => ({ default: { create: () => ({ get }) } }));
const { hackerNewsAPI } = await import("./api");
const { hackerNewsSource } = await import("./source");
const context = { signal: new AbortController().signal };

test("refresh continues after an isolated item failure and publishes the index last", async () => {
  commit.mockClear();
  await hackerNewsAPI.refreshCache();
  expect(commit).toHaveBeenCalledTimes(12);
  expect(commit.mock.calls.at(-1)?.[0]).toContain("hackernews:index");
  expect(entries.has("asm:source:{hackernews:story:12}:v1:result")).toBe(true);
  expect(entries.has("asm:source:{hackernews:story:2}:v1:result")).toBe(false);
});
test("a failed index refresh preserves the prior cache and reports the outage", async () => {
  await hackerNewsAPI.refreshCache();
  const before = new Map(entries);
  offline = true;
  try {
    await expect(hackerNewsAPI.refreshCache()).rejects.toThrow(
      "Failed to refresh cache"
    );
    expect(entries).toEqual(before);
    expect(await hackerNewsAPI.fetchTopStories()).toEqual(ids);
  } finally {
    offline = false;
  }
});

test("an outage fetching every story preserves the previous index", async () => {
  await hackerNewsAPI.refreshCache();
  const before = new Map(entries);
  itemsOffline = true;
  try {
    await expect(hackerNewsAPI.refreshCache()).rejects.toThrow(
      "Failed to refresh cache"
    );
    expect(entries).toEqual(before);
  } finally {
    itemsOffline = false;
  }
});

test("Hacker News exposes only supported operations and coalesces lookup misses", async () => {
  expect(hackerNewsSource.capabilities).toEqual({
    discovery: true,
    lookup: true,
    mediaProxy: false,
    oauth: false,
    thread: false,
    write: false,
  });
  get.mockClear();
  expect(await hackerNewsSource.lookup("01", context)).toBeNull();
  expect(await hackerNewsSource.lookup("-1", context)).toBeNull();
  const stories = await Promise.all(
    Array.from({ length: 50 }, () => hackerNewsSource.lookup("42", context))
  );
  expect(get).toHaveBeenCalledTimes(1);
  expect(stories[0]).toMatchObject({ id: 42, descendants: 0 });
  expect(await hackerNewsSource.lookup("500", context)).toBeNull();
  const page = await hackerNewsSource.discover({ page: 1, limit: 3 }, context);
  expect(page.items.map((story) => story.id)).toEqual([6, 5, 4]);
  expect(page.cursor).toBe("2");
  expect(page.total).toBe(ids.length);
  expect(hackerNewsSource.card(page.items[0])).toMatchObject({
    key: "6",
    source: "hackernews",
    published: 100_000,
  });
});
