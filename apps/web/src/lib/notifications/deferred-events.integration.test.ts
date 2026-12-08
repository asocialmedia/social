import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";

import {
  closeQueueConnections,
  getQueue,
  NOTIFICATIONS_QUEUE,
  redis,
} from "@asm/db";

import {
  flushNotificationEvents,
  newNotificationEvents,
  resetNotificationEvents,
} from "./deferred-events";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run deferred notification tests with bun run test --integration."
  );
}

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
});

async function until<T>(
  read: () => Promise<T>,
  ready: (result: T) => boolean
): Promise<T> {
  const deadline = Date.now() + 5000;
  let result = await read();
  while (!ready(result) && Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- Each poll observes the latest queue state.
    await Bun.sleep(20);
    // oxlint-disable-next-line no-await-in-loop -- Polling ends when Redis contains the job.
    result = await read();
  }
  return result;
}

describe("deferred notification events", () => {
  test("enqueues each event once when the transaction flushes", async () => {
    const events = newNotificationEvents();
    const notificationId = randomUUID();
    const recipientId = randomUUID();
    const createdQueue = getQueue(NOTIFICATIONS_QUEUE);
    const contentQueue = getQueue("content-events");
    const createdJobId = `notification-created-${notificationId}`;
    const findDeleted = async () => {
      const waiting = await contentQueue.getWaiting();
      return waiting.filter(
        (job) =>
          job.name === "notification-deleted" &&
          job.data.recipientId === recipientId
      );
    };

    events.created.push({ notificationId, recipientId });
    events.deleted.push(recipientId);
    expect(await createdQueue.getJob(createdJobId)).toBeUndefined();
    expect(await findDeleted()).toEqual([]);

    try {
      flushNotificationEvents(events, "test");
      const created = await until(
        () => createdQueue.getJob(createdJobId),
        Boolean
      );
      expect(created?.data).toEqual({ notificationId, recipientId });
      const deleted = await until(findDeleted, (jobs) => jobs.length > 0);
      expect(deleted.map((job) => job.data)).toEqual([{ recipientId }]);

      expect(events).toEqual({ created: [], deleted: [] });
      flushNotificationEvents(events, "test");
      expect(await findDeleted()).toHaveLength(1);
    } finally {
      await createdQueue.remove(createdJobId);
      const deleted = await findDeleted();
      await Promise.all(deleted.map((job) => job.remove()));
    }
  });

  test("a retried transaction starts clean after reset", () => {
    const events = newNotificationEvents();
    events.created.push({ notificationId: "stale", recipientId: "u1" });
    resetNotificationEvents(events);
    expect(events).toEqual({ created: [], deleted: [] });
  });

  test("an actual Redis enqueue rejection is handled after retries", async () => {
    const events = newNotificationEvents();
    const recipientId = randomUUID();
    events.deleted.push(recipientId);
    await getQueue("content-events").waitUntilReady();
    const log = spyOn(console, "error").mockImplementation(() => {});
    await redis.acl("SETUSER", "default", "-eval", "-evalsha");
    try {
      expect(() => flushNotificationEvents(events, "redis-acl")).not.toThrow();
      const errors = await until(
        () => Promise.resolve(log.mock.calls),
        (calls) =>
          calls.some(([message]) => String(message).includes("redis-acl"))
      );
      expect(errors).toContainEqual([
        "Failed to enqueue redis-acl notification removal event:",
        expect.objectContaining({ message: expect.stringContaining("NOPERM") }),
      ]);
    } finally {
      await redis.acl("SETUSER", "default", "+eval", "+evalsha");
      log.mockRestore();
    }
    const jobs = await getQueue("content-events").getWaiting();
    expect(jobs.some((job) => job.data.recipientId === recipientId)).toBe(
      false
    );
  });
});
