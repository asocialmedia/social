import { expect, test } from "bun:test";

import { RecommendationQueue } from "../../gusts/lib/recommendation-tracker";
import { createFeedbackJournal } from "./feedback-journal";
import type { FeedbackDisk } from "./feedback-journal";
import { createObservationQueue } from "./observation-queue";

function harness() {
  let now = 1_000_000;
  let key: string | null = null;
  let data: string | undefined;
  const disk: FeedbackDisk = {
    read: () => Promise.resolve(data),
    write: (value) => {
      data = value;
      return Promise.resolve();
    },
    readKey: () => Promise.resolve(key),
    writeKey: (value) => {
      key = value;
      return Promise.resolve();
    },
    random: (size) =>
      Promise.resolve(crypto.getRandomValues(new Uint8Array(size))),
  };
  const clock = {
    now: () => now,
    schedule: () => () => {},
    setTimeout: () => setTimeout(() => {}, 1),
    clearTimeout,
  };
  return {
    disk,
    clock,
    advance: (ms: number) => {
      now += ms;
    },
    journal: (session = "reader-A") => createFeedbackJournal(disk, session),
  };
}

test("signed observations survive process loss in flight and restore only unresolved receipts", async () => {
  const { journal, disk, clock, advance } = harness();
  const first = journal();
  const response = Promise.withResolvers<unknown>();
  const q = createObservationQueue(() => response.promise, clock);
  await q.setViewer("reader", first);
  const post = { networkRecommendationToken: "signed-private-value" };
  q.track("reader", post, "IMPRESSION");
  q.track("reader", post, "DWELL", 6500);
  const sending = q.flush();
  await first.settled();
  expect(await disk.read()).not.toContain("signed-private-value");
  const inflight = await journal().read();
  expect(inflight?.rows).toHaveLength(2);
  response.resolve({ accepted: 0, outcomes: ["ignored", "retry"] });
  await sending;
  await first.settled();
  const sent: string[] = [];
  const second = journal();
  const restored = createObservationQueue(({ events }) => {
    sent.push(...events.map((item) => item.eventType));
    return Promise.resolve({ accepted: 1 });
  }, clock);
  await restored.setViewer("reader", second);
  await restored.flush();
  expect(sent).toEqual([]);
  const resumed = await second.read();
  expect(resumed?.resumeAt).toBe(clock.now() + 4000);
  advance(4000);
  await restored.flush();
  expect(sent).toEqual(["DWELL"]);
  await second.settled();
  expect(await disk.read()).toBeUndefined();
});

test("a new session, corruption and logout cannot recover earlier observations", async () => {
  const { journal, disk } = harness();
  const original = journal();
  original.save(
    [{ at: 1, event: { postId: "p", eventType: "IMPRESSION" } }],
    0
  );
  await original.settled();
  const saved = await original.read();
  expect(saved?.rows).toHaveLength(1);
  expect(await journal("reader-B").read()).toBeUndefined();
  await disk.write("broken");
  expect(await original.read()).toBeUndefined();
  original.save(
    [{ at: 2, event: { postId: "p", eventType: "IMPRESSION" } }],
    0
  );
  original.clear();
  await original.settled();
  expect(await disk.read()).toBeUndefined();
  expect(await disk.readKey()).toBeNull();
});

test("ASM impressions and dwell restore in order with stable event IDs and expire at fifteen minutes", async () => {
  const { clock, journal, advance } = harness();
  const storage = journal();
  const q = new RecommendationQueue(
    () => Promise.reject(new Error("offline")),
    clock,
    storage
  );
  await q.ready();
  q.push("IMPRESSION", "p");
  expect(q.size).toBe(1);
  q.push("DWELL", "p", 5500);
  await q.flush();
  await storage.settled();
  const snapshot = await storage.read();
  const saved = snapshot?.rows ?? [];
  expect(saved).toHaveLength(2);
  const delivered: unknown[] = [];
  const replay = new RecommendationQueue(
    (events) => {
      delivered.push(...events);
      return Promise.resolve();
    },
    clock,
    journal()
  );
  await replay.ready();
  advance(5000);
  await replay.flush();
  expect(delivered).toEqual(
    saved.map((row) => ("event" in row ? row.event : null))
  );
  await storage.settled();
  expect(await storage.read()).toBeUndefined();
  q.push("IMPRESSION", "late");
  await storage.settled();
  advance(900_000);
  const expired = new RecommendationQueue(
    () => Promise.reject(new Error("unexpected")),
    clock,
    journal()
  );
  await expired.ready();
  expect(expired.size).toBe(0);
});

test("a delayed write racing logout cannot repopulate the next session", async () => {
  const { disk, journal } = harness();
  const entered = Promise.withResolvers<boolean>();
  const released = Promise.withResolvers<boolean>();
  const { write } = disk;
  disk.write = async (data) => {
    if (data) {
      entered.resolve(true);
      await released.promise;
    }
    await write(data);
  };
  const before = journal();
  before.save([{ at: 1, event: { postId: "p", eventType: "IMPRESSION" } }], 0);
  await entered.promise;
  before.clear();
  const after = journal("another");
  const restored = after.read();
  released.resolve(true);
  expect(await restored).toBeUndefined();
  expect(await disk.readKey()).toBeNull();
  expect(await disk.read()).toBeUndefined();
});

test("a storage failure cannot block a live send or expose a plain receipt", async () => {
  const { disk, clock, journal } = harness();
  disk.writeKey = () => Promise.reject(new Error("locked"));
  let attempts = 0;
  const q = createObservationQueue(() => {
    attempts += 1;
    return Promise.resolve({ accepted: 1 });
  }, clock);
  const storage = journal();
  await q.setViewer("reader", storage);
  q.track("reader", { networkRecommendationToken: "signed" }, "VIEW_COMPLETE");
  await storage.settled();
  expect(await disk.read()).toBeUndefined();
  await q.flush();
  expect(attempts).toBe(1);
});
