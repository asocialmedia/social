import { expect, setSystemTime, test } from "bun:test";

import { createFeedbackDelivery } from "./feedback-delivery";
import type { FeedbackEvent } from "./feedback-delivery";

const impression: FeedbackEvent = {
  eventId: "stable",
  eventType: "IMPRESSION",
  postId: "p",
  networkSource: "asm",
  networkToken: "receipt",
};

test("a lost network reply does not resend acknowledged native events", async () => {
  const calls: string[] = [];
  let offline = true;
  const queue = createFeedbackDelivery(
    (path, options) => {
      calls.push(path);
      const payload = JSON.parse(String(options.body));
      expect(payload.viewerId).toBe("first");
      if (path === "/api/network/events") {
        expect(payload.events[0]).toEqual({
          networkToken: "receipt",
          eventType: "IMPRESSION",
        });
      } else {
        expect(payload.events[0].eventId).toBe("stable");
        expect(payload.events[0].networkToken).toBeUndefined();
      }
      if (offline && path === "/api/network/events") {
        throw new Error("offline");
      }
      return Promise.resolve(Response.json({ accepted: 1 }));
    },
    () => true,
    () => {}
  );
  queue.setViewer("first");
  queue.push("first", impression);
  await queue.flush();
  offline = false;
  await queue.flush();
  expect(calls).toEqual([
    "/api/recommendations/events",
    "/api/network/events",
    "/api/network/events",
  ]);
  expect(queue.size()).toBe(0);
});

test("network success survives native throttling and a concurrent flush", async () => {
  const calls: string[] = [];
  const pending = Promise.withResolvers<Response>();
  let learned = 0;
  const queue = createFeedbackDelivery(
    (path) => {
      calls.push(path);
      return calls.length === 1
        ? pending.promise
        : Promise.resolve(Response.json({ accepted: 1 }));
    },
    () => true,
    () => {
      learned += 1;
    }
  );
  queue.setViewer("reader");
  queue.push("reader", impression);
  const first = queue.flush();
  await queue.flush();
  pending.resolve(new Response(null, { status: 429 }));
  await first;
  await queue.flush();
  expect(learned).toBe(1);
  expect(calls).toEqual([
    "/api/recommendations/events",
    "/api/network/events",
    "/api/recommendations/events",
  ]);
});

test("a stale response cannot replace a later account's work", async () => {
  const pending = Promise.withResolvers<Response>();
  const viewers: string[] = [];
  const queue = createFeedbackDelivery(
    (_path, options) => {
      viewers.push(JSON.parse(String(options.body)).viewerId);
      return viewers.length === 1
        ? pending.promise
        : Promise.resolve(Response.json({ accepted: 0 }));
    },
    () => true,
    () => {}
  );
  queue.setViewer("old");
  queue.push("old", { ...impression, networkToken: undefined });
  const first = queue.flush();
  queue.setViewer("new");
  queue.push("new", { ...impression, networkToken: undefined });
  expect(queue.size()).toBe(1);
  queue.push("old", impression);
  pending.reject(new Error("timeout"));
  await first;
  await queue.flush();
  expect(viewers).toEqual(["old", "new"]);
});

test("consent is checked again, signed external events never enter native storage", async () => {
  let enabled = true;
  const calls: string[] = [];
  const queue = createFeedbackDelivery(
    (path) => {
      calls.push(path);
      return Promise.resolve(new Response(null, { status: 400 }));
    },
    () => enabled,
    () => {}
  );
  queue.setViewer("reader");
  queue.push("reader", impression);
  enabled = false;
  await queue.flush();
  expect(calls).toEqual([]);
  enabled = true;
  queue.setViewer("reader");
  queue.push("reader", {
    ...impression,
    networkSource: "mastodon",
    eventType: "BOOKMARK",
  });
  await queue.flush();
  expect(calls).toEqual(["/api/network/events"]);
  expect(queue.size()).toBe(0);
});

test("back off on transport errors, expire old work and forget signed-out viewers", async () => {
  const start = Date.now();
  const keepalive: (boolean | undefined)[] = [];
  const queue = createFeedbackDelivery(
    (_path, options) => {
      keepalive.push(options.keepalive);
      return Promise.resolve(new Response(null, { status: 503 }));
    },
    () => true,
    () => {}
  );
  try {
    setSystemTime(start);
    queue.setViewer("reader");
    for (let index = 0; index < 6; index += 1) {
      queue.push("reader", { ...impression, networkToken: "x".repeat(8000) });
    }
    await queue.flush();
    expect(keepalive).toEqual([true, false]);
    expect(queue.retryDelay()).toBe(4000);
    setSystemTime(start + 15 * 60_000);
    await queue.flush();
    expect(queue.size()).toBe(0);
    queue.push("reader", impression);
    queue.setViewer(undefined);
    queue.push("reader", impression);
    await queue.flush();
    expect(keepalive).toHaveLength(2);
  } finally {
    setSystemTime();
  }
});

test("retry only unresolved signed observations in their original order", async () => {
  const sent: string[][] = [];
  let learned = 0;
  const queue = createFeedbackDelivery(
    (_path, options) => {
      const body = JSON.parse(String(options.body));
      sent.push(body.events.map((entry: FeedbackEvent) => entry.networkToken));
      return Promise.resolve(
        Response.json(
          sent.length === 1
            ? {
                accepted: 1,
                outcomes: [
                  "accepted",
                  "retry",
                  "ignored",
                  "retry",
                  "unchanged",
                ],
              }
            : { accepted: 0, outcomes: ["unchanged", "ignored"] }
        )
      );
    },
    () => true,
    () => {
      learned += 1;
    }
  );
  queue.setViewer("reader");
  for (const networkToken of ["a", "b", "c", "d", "e"]) {
    queue.push("reader", {
      ...impression,
      eventType: "VOTE",
      networkSource: "bluesky",
      networkToken,
    });
  }
  await queue.flush();
  expect(queue.size()).toBe(2);
  await queue.flush();
  expect(sent).toEqual([
    ["a", "b", "c", "d", "e"],
    ["b", "d"],
  ]);
  expect(learned).toBe(1);
  expect(queue.size()).toBe(0);
});

test("malformed 2xx receipts cannot retire a batch or mark it learned", async () => {
  await Promise.all(
    [
      null,
      {},
      { accepted: 2 },
      { accepted: -1 },
      { accepted: 0, outcomes: [] },
      { accepted: 0, outcomes: ["accepted"] },
      { accepted: 0, outcomes: ["unknown"] },
    ].map(async (response) => {
      let learned = 0;
      const reply = Promise.resolve(Response.json(response));
      const queue = createFeedbackDelivery(
        () => reply,
        () => true,
        () => {
          learned += 1;
        }
      );
      queue.setViewer("reader");
      queue.push("reader", { ...impression, networkSource: "bluesky" });
      await queue.flush();
      expect(queue.size()).toBe(1);
      expect(learned).toBe(0);
    })
  );
});
