import { expect, test } from "bun:test";

import { normalizePost } from "./bluesky/normalize";
import { postViewSchema } from "./bluesky/schemas";
import { readDiscoveryWindow } from "./discovery";
import {
  createFeedWatchdog,
  createFeedReadScheduler,
  feedChangeSchema,
  shouldReadFeed,
} from "./feed-events";
import { postFixture } from "./testing/fixtures";

test("a burst coalesces and an event during a read schedules exactly one follow-up", async () => {
  const first = Promise.withResolvers<undefined>();
  const started = Promise.withResolvers<undefined>();
  const completed = Promise.withResolvers<undefined>();
  let calls = 0;
  const scheduler = createFeedReadScheduler(async () => {
    calls += 1;
    if (calls === 1) {
      started.resolve();
      await first.promise;
    } else {
      completed.resolve();
    }
  }, 1);
  for (let i = 0; i < 1000; i += 1) {
    scheduler.schedule();
  }
  await started.promise;
  expect(calls).toBe(1);
  for (let i = 0; i < 1000; i += 1) {
    scheduler.schedule();
  }
  first.resolve();
  await completed.promise;
  scheduler.stop();
  expect(calls).toBe(2);
});

test("unsubscribe cancels pending work and ignores later hints", async () => {
  let calls = 0;
  const scheduler = createFeedReadScheduler(() => {
    calls += 1;
    return Promise.resolve();
  }, 1);
  scheduler.schedule();
  scheduler.stop();
  scheduler.schedule();
  await Bun.sleep(10);
  expect(calls).toBe(0);
  expect(feedChangeSchema.safeParse({ source: "forged" }).success).toBe(false);
});

test.each(["all", "video"] as const)(
  "%s load-more skips empty and duplicate pages without restarting the visible feed",
  async (content) => {
    const known = normalizePost(postViewSchema.parse(postFixture));
    const fresh = { ...known, id: `${known.id}2` };
    const pages = [
      { cursor: "second", items: [known], partial: false },
      { cursor: "third", items: [], partial: false },
      { cursor: "fourth", items: [fresh, fresh], partial: false },
    ];
    const cursors: (string | null)[] = [];
    const result = await readDiscoveryWindow(
      {
        content,
        cursor: "first",
        fetch: (url) => {
          cursors.push(
            new URL(url, "https://asm.test").searchParams.get("cursor")
          );
          return Promise.resolve(Response.json(pages.shift()));
        },
        mode: "latest",
        signal: new AbortController().signal,
      },
      new Set([known.id])
    );
    expect(cursors).toEqual(["first", "second", "third"]);
    expect(result.items.map((item) => item.id)).toEqual([fresh.id]);
    expect(result.cursor).toBe("fourth");
  }
);

test("web and native route change signals to the relevant active feeds", () => {
  const latest = { source: "bluesky", mode: "latest" } as const;
  expect(shouldReadFeed(latest, "bluesky", "personalized")).toBe(true);
  expect(shouldReadFeed(latest, "bluesky", "latest")).toBe(true);
  expect(shouldReadFeed(latest, "bluesky", "trending")).toBe(false);
  expect(shouldReadFeed(latest, "asm")).toBe(false);
  expect(shouldReadFeed(latest, "bluesky-following")).toBe(false);
  expect(shouldReadFeed({ source: "connected" }, "bluesky", "trending")).toBe(
    true
  );
});

test("the feed watchdog reconnects once on silence and cancels on teardown", async () => {
  let reconnects = 0;
  const watchdog = createFeedWatchdog(() => {
    reconnects += 1;
  }, 30);
  watchdog.reset();
  watchdog.reset();
  await Bun.sleep(75);
  expect(reconnects).toBe(1);
  watchdog.reset();
  watchdog.clear();
  await Bun.sleep(45);
  expect(reconnects).toBe(1);
});

test("World hints wake RSS consumers without probing unrelated feeds", () => {
  const hint = feedChangeSchema.parse({ source: "world" });
  expect(shouldReadFeed(hint, "world")).toBe(true);
  expect(shouldReadFeed(hint, "bluesky")).toBe(false);
  expect(shouldReadFeed(hint, "asm")).toBe(false);
  expect(shouldReadFeed({ source: "connected" }, "world")).toBe(true);
  expect(shouldReadFeed({ source: "network", revision: 3 }, "world")).toBe(
    false
  );
  expect(
    feedChangeSchema.safeParse({ source: "network", revision: -1 }).success
  ).toBe(false);
});

test("Mastodon follow changes reach only matching external subscriptions", () => {
  const change = { source: "mastodon-following" as const };
  expect(shouldReadFeed(change, "external-following")).toBe(true);
  expect(shouldReadFeed(change, "external")).toBe(true);
  expect(shouldReadFeed(change, "mastodon-following")).toBe(true);
  expect(shouldReadFeed(change, "bluesky-following")).toBe(false);
  expect(shouldReadFeed(change, "asm")).toBe(false);
});

test("a missed feed hint gets a bounded fallback read that stops with its subscription", async () => {
  const notified = Promise.withResolvers<undefined>();
  let reads = 0;
  const scheduler = createFeedReadScheduler(
    () => {
      reads += 1;
      notified.resolve();
      return Promise.resolve();
    },
    1,
    20
  );
  await notified.promise;
  scheduler.stop();
  await Bun.sleep(45);
  expect(reads).toBe(1);
});
