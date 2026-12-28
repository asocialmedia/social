import { expect, test } from "bun:test";

import { searchWorld, sortWorld } from "@asm/ui/lib/world-filters";
import {
  worldFeedPost,
  WorldOrderChangedError,
} from "@asm/ui/lib/world-stories";
import type { WorldStory } from "@asm/ui/lib/world-stories";

import {
  parseStories,
  fetchWorld,
  fetchSavedKeys,
  setWorldBookmark,
  savedKey,
} from "./world-api";

const story: WorldStory = {
  key: "a".repeat(64),
  source: "bbc",
  title: "Launch",
  published: 20,
  summary: "A rocket",
  url: "https://example.org/launch",
  author: "Alex",
  tags: ["Orbit"],
};
const hn: WorldStory = {
  ...story,
  source: "hackernews",
  hnId: 42,
  key: "b".repeat(64),
  url: "https://example.org/other",
  published: 10,
};

test("World validates remote media and uses the same outlet filters and ranks as web", () => {
  const stories = parseStories([
    story,
    hn,
    { ...story, source: "invalid" },
    { ...story, url: "data:text/plain,example" },
    { ...story, media: { kind: "video", url: "file:///a" } },
    null,
  ]);
  expect(stories).toEqual([story, hn]);
  expect(searchWorld(stories, "bbc", "rocket ORBIT")).toEqual([story]);
  expect(sortWorld(stories, "Trending", { [hn.key]: 4 }, 20)).toEqual([
    hn,
    story,
  ]);
});

test("World keeps existing HN saves and uses the authenticated snapshot endpoint for RSS", async () => {
  const calls: string[] = [];
  const baseFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    expect(new Headers(init?.headers).get("cookie")).toBe("session=test");
    if (url.endsWith("bookmark-states")) {
      return Promise.resolve(Response.json({ bookmarked: { 42: true } }));
    }
    if (url.endsWith("keys=1")) {
      return Promise.resolve(Response.json([story.key]));
    }
    return Promise.resolve(new Response(null, { status: 204 }));
  }) as unknown as typeof fetch;
  const options = {
    apiBase: "https://api.test",
    baseFetch,
    cookie: "session=test",
  };
  const saved = await fetchSavedKeys([story, hn], options);
  expect(saved.has(savedKey(story))).toBe(true);
  expect(saved.has(savedKey(hn))).toBe(true);
  expect(await setWorldBookmark(hn, false, options)).toBe(true);
  expect(await setWorldBookmark(story, true, options)).toBe(true);
  expect(calls).toContain("DELETE https://api.test/api/hackernews/42/bookmark");
  expect(calls).toContain(
    `POST https://api.test/api/world/bookmarks?key=${story.key}`
  );
});

test("World retains only publisher-supplied view counts for native cards", () => {
  const stories = parseStories([
    story,
    ...[0, 1456, -5, 1.1, "7", null].map((viewCount) => ({
      ...story,
      viewCount,
    })),
  ]);
  expect(stories.map((item) => item.viewCount)).toEqual([
    undefined,
    0,
    1456,
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(
    stories.map((item) => worldFeedPost(item, "/world/bbc.ico").viewCount)
  ).toEqual(stories.map((item) => item.viewCount));
});

test.each(["first.10", "changed.10", null])(
  "mobile Home only retries expired cursors for the same order (rebuilt head %s)",
  async (head) => {
    const calls: string[] = [];
    const baseFetch = ((input: RequestInfo | URL) => {
      const url = new URL(String(input));
      calls.push(url.searchParams.get("cursor") ?? "head");
      return Promise.resolve(
        url.searchParams.has("cursor")
          ? new Response(null, { status: 410 })
          : Response.json({ stories: [story], nextCursor: head })
      );
    }) as unknown as typeof fetch;
    const options = {
      apiBase: "https://api.test",
      baseFetch,
      cookie: "session=test",
    };
    const params = "home=1&profile=x";
    await expect(
      fetchWorld(options, params, "first.20")
    ).rejects.toBeInstanceOf(WorldOrderChangedError);
    expect(calls).toEqual(
      head === "first.10"
        ? ["first.20", "head", "first.20"]
        : ["first.20", "head"]
    );
    const refreshed = await fetchWorld(options, params);
    expect(refreshed.stories).toEqual([story]);
    expect(refreshed.nextCursor).toBe(head);
  }
);

test("every native World page and live head sends exactly one current edition", async () => {
  const calls: string[][] = [];
  const baseFetch = ((input: RequestInfo | URL) => {
    calls.push(new URL(String(input)).searchParams.getAll("edition"));
    return Promise.resolve(
      Response.json({ stories: [story], nextCursor: null })
    );
  }) as unknown as typeof fetch;
  const options = {
    apiBase: "https://example.test",
    baseFetch,
    cookie: "test",
  };
  await fetchWorld(options, "source=all&sort=Mixed");
  await fetchWorld(options, "edition=2&source=all&live=1");
  await fetchWorld(options, "home=1&edition=2&profile=test", "window.2");
  expect(calls).toEqual([["2"], ["2"], ["2"]]);
});

test("mobile World can finish a rebuilt order with a genuine terminal cursor response", async () => {
  const calls: (string | null)[] = [];
  const baseFetch = ((input: RequestInfo | URL) => {
    const cursor = new URL(String(input)).searchParams.get("cursor");
    calls.push(cursor);
    if (calls.length === 1) {
      return Promise.resolve(new Response(null, { status: 410 }));
    }
    const page = cursor
      ? { stories: [hn], nextCursor: null }
      : { stories: [story], nextCursor: "window.10" };
    return Promise.resolve(Response.json(page));
  }) as unknown as typeof fetch;
  const finalPage = await fetchWorld(
    { apiBase: "https://api.test", baseFetch, cookie: "session=test" },
    "sort=Latest",
    "window.20"
  );
  expect(calls).toEqual(["window.20", null, "window.20"]);
  expect(finalPage.stories).toEqual([hn]);
  expect(finalPage.nextCursor).toBeNull();
});
