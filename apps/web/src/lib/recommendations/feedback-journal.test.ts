import { expect, test, setSystemTime, afterEach } from "bun:test";

import { IDBFactory } from "fake-indexeddb";

import { createFeedbackDelivery } from "./feedback-delivery";
import { createBrowserJournal } from "./feedback-journal";

const learned = () => {
  // Delivery tests do not invalidate live settings.
};
const offline = () => Promise.reject(new Error("offline"));

function harness() {
  const db = new IDBFactory();
  const held = new Set<string>();
  function lock(id: string) {
    if (held.has(id)) {
      return Promise.resolve(undefined);
    }
    held.add(id);
    return Promise.resolve(() => {
      held.delete(id);
    });
  }
  const open = (session = "same") => createBrowserJournal(session, db, lock);
  const event = {
    eventId: "event",
    postId: "post",
    eventType: "IMPRESSION" as const,
    networkToken: "signed",
    networkSource: "asm",
  };

  let consent = true;
  const make = (fetcher: Parameters<typeof createFeedbackDelivery>[0]) =>
    createFeedbackDelivery(fetcher, () => consent, learned);
  return {
    open,
    event,
    make,
    revoke() {
      consent = false;
    },
  };
}

test("a session restart replays only the failed destination with the original event", async () => {
  const { make, open, event } = harness();
  const disk = open();
  const queue = make((path) =>
    Promise.resolve(
      Response.json(
        { accepted: 1 },
        { status: path.includes("/network/") ? 503 : 200 }
      )
    )
  );
  await queue.setViewer("reader", disk);
  queue.push("reader", event);
  await queue.flush();
  await disk.settled();
  await disk.close();
  const calls: string[] = [];
  const replay = make((path, init) => {
    calls.push(path);
    expect(JSON.parse(String(init.body)).events).toEqual([
      { networkToken: "signed", eventType: "IMPRESSION" },
    ]);
    return Promise.resolve(
      Response.json({ accepted: 0, outcomes: ["ignored"] })
    );
  });
  const recovered = open();
  await replay.setViewer("reader", recovered);
  await replay.flush();
  expect(calls).toEqual(["/api/network/events"]);
  await recovered.close();
  const check = open();
  await replay.setViewer("reader", check);
  expect(replay.size()).toBe(0);
  await check.close();
});

test("active tabs own independent snapshots and a new login cannot recover the old session", async () => {
  const { make, open, event } = harness();
  const first = open();
  const second = open();

  const initial = make(offline);
  await initial.setViewer("reader", first);
  initial.push("reader", event);
  await first.settled();
  const other = make(offline);
  await other.setViewer("reader", second);
  expect(other.size()).toBe(0);
  await second.close();
  await first.close();
  const fresh = open("new");
  await other.setViewer("reader", fresh);
  expect(other.size()).toBe(0);
  await fresh.close();
});

test("revocation during a failed send permanently removes that observation", async () => {
  const { make, open, event, revoke } = harness();
  const send = Promise.withResolvers<Response>();
  const queue = make(() => send.promise);
  const first = open();
  await queue.setViewer("reader", first);
  queue.push("reader", event);
  const pending = queue.flush();
  await first.settled();
  revoke();
  queue.prune();
  send.reject(new Error("offline"));
  await pending;
  expect(queue.size()).toBe(0);
  await first.close();
  const fresh = open();
  expect(await fresh.read()).toEqual({ native: [], network: [] });
  await fresh.close();
});

afterEach(() => setSystemTime());

test("a restart after a lost reply preserves event IDs without storing explicit actions", async () => {
  const { make, open, event } = harness();
  const disk = open();
  const response = Promise.withResolvers<Response>();
  const queue = make(() => response.promise);
  await queue.setViewer("reader", disk);
  queue.push("reader", event);
  expect(queue.size()).toBe(1);
  queue.push("reader", {
    ...event,
    eventId: "newer",
    eventType: "REMOVE_DOWNVOTE",
  });
  const request = queue.flush();
  await disk.close();
  const fresh = open();
  const saved = await fresh.read();
  expect(saved.native).toHaveLength(1);
  expect(saved.network).toHaveLength(1);
  expect(saved.native[0].event.eventId).toBe("event");
  expect(saved.native[0].event.networkToken).toBeUndefined();
  expect(saved.network[0].event.networkToken).toBe("signed");
  response.resolve(Response.json({ accepted: 0 }));
  await request;
  await fresh.close();
});

test("expired work is purged on restart and never sent", async () => {
  const { make, open, event } = harness();
  const now = Date.now();
  setSystemTime(now);
  const before = open();
  const queue = make(offline);
  await queue.setViewer("reader", before);
  queue.push("reader", event);
  await before.close();
  setSystemTime(now + 900_000);
  const after = open();
  await queue.setViewer("reader", after);
  expect(queue.size()).toBe(0);
  await after.close();
  const next = open();
  expect(await next.read()).toEqual({ native: [], network: [] });
  await next.close();
});

test("unavailable browser storage falls back to the two in-memory sends", async () => {
  const { make, event } = harness();
  const disk = createBrowserJournal("login", new IDBFactory(), () =>
    Promise.reject(new Error("unavailable"))
  );
  const paths: string[] = [];
  const queue = make((path) => {
    paths.push(path);
    return Promise.resolve(Response.json({ accepted: 1 }));
  });
  await queue.setViewer("reader", disk);
  queue.push("reader", event);
  await queue.flush();
  expect(paths).toHaveLength(2);
  await disk.close();
});
