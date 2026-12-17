import { expect, mock, test } from "bun:test";

const invalidateStories = mock();
const setStories = mock();
const setStory = mock();
mock.module("./cache", () => ({
  hackerNewsCache: { invalidateStories, setStories, setStory },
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
    return Promise.resolve({ id: Number(path.slice(5, -5)) });
  },
}));
mock.module("ky", () => ({ default: { create: () => ({ get }) } }));
const { hackerNewsAPI } = await import("./api");

test("refresh keeps backups and continues warming other stories after an isolated reset", async () => {
  await hackerNewsAPI.refreshCache();
  expect(setStories).toHaveBeenCalledWith(ids);
  expect(setStory).toHaveBeenCalledTimes(11);
  expect(setStory).toHaveBeenCalledWith({ id: 12 });
  expect(invalidateStories).not.toHaveBeenCalled();
});
test("a failed index refresh preserves the prior cache and reports the outage", async () => {
  offline = true;
  try {
    await expect(hackerNewsAPI.refreshCache()).rejects.toThrow(
      "Failed to refresh cache"
    );
    expect(invalidateStories).not.toHaveBeenCalled();
  } finally {
    offline = false;
  }
});

test("an outage fetching every story preserves the previous index", async () => {
  setStories.mockClear();
  itemsOffline = true;
  try {
    await expect(hackerNewsAPI.refreshCache()).rejects.toThrow(
      "Failed to refresh cache"
    );
    expect(setStories).not.toHaveBeenCalled();
  } finally {
    itemsOffline = false;
  }
});
