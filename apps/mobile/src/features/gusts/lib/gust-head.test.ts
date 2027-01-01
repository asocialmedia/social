import { afterEach, expect, mock, test } from "bun:test";

import type { PostsPage } from "@/features/feed/lib/feed-types";

import {
  cachedGustHead,
  gustHeadKey,
  gustHeads,
  readGustHead,
} from "./gust-head";

afterEach(() => gustHeads.clear());

const network = { locale: "en", profile: "main", scope: "confirmed" };
const key = gustHeadKey("https://example.org", "one", "personalized", network);
const page: PostsPage = { posts: [], nextCursor: "next" };

test("an idle Gusts read, a simultaneous visit and a quick return share one first page", async () => {
  const load = mock(() => Promise.resolve(page));
  const idle = readGustHead(key, load);
  const opening = readGustHead(key, load);
  expect(await opening).toBe(await idle);
  expect(await readGustHead(key, load)).toBe(page);
  expect(load).toHaveBeenCalledTimes(1);
  await readGustHead(key, load, true);
  expect(load).toHaveBeenCalledTimes(2);
  gustHeads.patch(key, { fetchedAt: Date.now() - 120_001 });
  expect(cachedGustHead(key)).toBeNull();
  await readGustHead(key, load);
  expect(load).toHaveBeenCalledTimes(3);
});

test("Gusts never crosses accounts, profiles, API origins, locales, tabs or policy scopes", async () => {
  await readGustHead(key, () => Promise.resolve(page));
  for (const other of [
    gustHeadKey("https://example.org", null, "personalized", network),
    gustHeadKey("https://example.org", "two", "personalized", network),
    gustHeadKey("https://other.org", "one", "personalized", network),
    gustHeadKey("https://example.org", "one", "latest", network),
    ...[{ locale: "de" }, { profile: "second" }, { scope: "updated" }].map(
      (change) =>
        gustHeadKey("https://example.org", "one", "personalized", {
          ...network,
          ...change,
        })
    ),
  ]) {
    expect(cachedGustHead(other)).toBeNull();
  }
  for (const id of ["2", "3", "4"]) {
    gustHeads.setData(id, page);
  }
  expect(gustHeads.size).toBe(3);
  expect(cachedGustHead(key)).toBeNull();
});

test("sign-out discards an outstanding preload and a failed read can retry", async () => {
  const pending = readGustHead(key, () => Promise.resolve(page));
  gustHeads.clear();
  await expect(pending).rejects.toThrow();
  expect(cachedGustHead(key)).toBeNull();
  await expect(
    readGustHead(key, () => {
      throw new Error("offline");
    })
  ).rejects.toThrow("offline");
  expect(await readGustHead(key, () => Promise.resolve(page))).toBe(page);
  gustHeads.markStale(key);
  expect(cachedGustHead(key)).toBeNull();
});
