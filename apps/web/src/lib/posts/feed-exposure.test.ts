import { afterAll, expect, test } from "bun:test";

import { otherFeedExposures, rememberFeedExposure } from "./feed-exposure";

const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
const values = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  },
});
afterAll(() => {
  if (original) {
    Object.defineProperty(globalThis, "sessionStorage", original);
  } else {
    Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});

test("Home and Gusts suppress opposite-feed exposures without sharing another viewer's history", () => {
  rememberFeedExposure("viewer", "home", "video-one", 1000);
  rememberFeedExposure("other-viewer", "home", "private-view", 1000);
  expect([...otherFeedExposures("viewer", "gusts", 2000)]).toEqual([
    "video-one",
  ]);
  expect(otherFeedExposures("viewer", "home", 2000).size).toBe(0);
  expect(otherFeedExposures("viewer", "gusts", 8_000_000).size).toBe(1);
  expect(otherFeedExposures("viewer", "gusts", 90_000_000).size).toBe(0);
});

test("exposure history is bounded and malformed storage cannot break a feed", () => {
  for (let index = 0; index < 650; index += 1) {
    rememberFeedExposure("bounded", "home", String(index), 1000 + index);
  }
  expect(otherFeedExposures("bounded", "gusts", 2000).size).toBe(600);
  values.set("asm:feed-exposure:broken", "invalid");
  expect(otherFeedExposures("broken", "gusts").size).toBe(0);
});

test("Explore and Home exclude the other surface's seen posts while keeping the viewer isolated", () => {
  rememberFeedExposure("explorer", "home", "home-post", 1000);
  rememberFeedExposure("explorer", "explore", "novel-post", 1100);
  expect([...otherFeedExposures("explorer", "explore", 2000)]).toEqual([
    "home-post",
  ]);
  expect([...otherFeedExposures("explorer", "home", 2000)]).toEqual([
    "novel-post",
  ]);
  expect(otherFeedExposures("other-explorer", "explore", 2000).size).toBe(0);
});

test("a twelve-hour return excludes previously consumed posts without moving a short navigation back", () => {
  rememberFeedExposure("returning", "home", "consumed", 1000);
  expect(otherFeedExposures("returning", "home", 60_000).has("consumed")).toBe(
    false
  );
  expect(
    otherFeedExposures("returning", "home", 12 * 60 * 60_000).has("consumed")
  ).toBe(true);
});

test("a fresh document excludes its own previous browsing session without waiting thirty minutes", () => {
  const snapshot = JSON.stringify([
    {
      at: 1000,
      id: "already-viewed",
      session: "previous-document",
      surface: "home",
    },
  ]);
  expect(
    otherFeedExposures("reload", "home", 1100, snapshot).has("already-viewed")
  ).toBe(true);
});

test("switching Home modes excludes viewed content while the currently scrolling mode keeps its cards", () => {
  rememberFeedExposure(
    "tab-reader",
    "home",
    "viewed-in-for-you",
    1000,
    "personalized"
  );
  expect(
    otherFeedExposures("tab-reader", "home", 1100, undefined, "personalized")
      .size
  ).toBe(0);
  expect(
    otherFeedExposures("tab-reader", "home", 1100, undefined, "trending").has(
      "viewed-in-for-you"
    )
  ).toBe(true);
  expect(
    otherFeedExposures(
      "tab-reader",
      "explore",
      1100,
      undefined,
      "personalized"
    ).has("viewed-in-for-you")
  ).toBe(true);
});

test("a cached Home preview can replay its own mode while fresh discovery and other surfaces still suppress seen posts", () => {
  const snapshot = JSON.stringify(
    ["personalized", "trending"].map((feed) => ({
      id: feed,
      at: 1000,
      session: "old",
      surface: "home",
      feed,
    }))
  );
  const ids = new Set(["personalized", "trending"]);
  const exposure = (surface: "home" | "explore", restored?: Set<string>) =>
    otherFeedExposures(
      "viewer",
      surface,
      3000,
      snapshot,
      "personalized",
      restored
    );
  expect([...exposure("home", ids)]).toEqual(["trending"]);
  expect(exposure("home")).toEqual(ids);
  expect(exposure("explore", ids)).toEqual(ids);
});
