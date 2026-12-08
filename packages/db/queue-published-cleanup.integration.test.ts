import { afterAll, expect, test } from "bun:test";

import {
  closeQueueConnections,
  enqueueMessagePush,
  enqueueMessageSearchBackfill,
  enqueueMessageSearchCount,
  enqueueMessageSearchOutbox,
  enqueueNotificationCreated,
  getQueue,
  MESSAGE_SEARCH_BACKFILL_QUEUE,
  MESSAGE_SEARCH_COUNT_QUEUE,
  MESSAGE_SEARCH_LIVE_QUEUE,
  NOTIFICATIONS_QUEUE,
  registerMaintenanceSchedulers,
  schedulePublishedNotificationCleanup,
} from "./queue";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run queue scheduler tests with bun run test --integration.");
}

const notifications = getQueue(NOTIFICATIONS_QUEUE);
const maintenance = getQueue("maintenance");
afterAll(closeQueueConnections);

const retryOptions = {
  attempts: 5,
  backoff: { delay: 1000, type: "exponential" },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

test("DM pushes use a stable message-recipient job ID with retries", async () => {
  const messageId = crypto.randomUUID();
  const recipientId = crypto.randomUUID();
  const jobId = `message-push-${messageId}-${recipientId}`;
  await enqueueMessagePush(messageId, recipientId);
  await enqueueMessagePush(messageId, recipientId);
  const job = await notifications.getJob(jobId);
  expect(job).toMatchObject({
    data: { messageId, recipientId },
    id: jobId,
    name: "message-push",
    opts: retryOptions,
  });
  await job?.remove();
});

test("notification creation uses the isolated retrying queue", async () => {
  const notificationId = crypto.randomUUID();
  const recipientId = crypto.randomUUID();
  const jobId = `notification-created-${notificationId}`;
  await enqueueNotificationCreated(recipientId, notificationId);
  const job = await notifications.getJob(jobId);
  expect(job).toMatchObject({
    data: { notificationId, recipientId },
    id: jobId,
    name: "notification-created",
    opts: retryOptions,
  });
  await job?.remove();
});

test("published notification cleanup is delayed in the maintenance queue", async () => {
  const notificationId = crypto.randomUUID();
  const job = await schedulePublishedNotificationCleanup(notificationId).then(
    () => maintenance.getJob(`cleanup-published-notif-${notificationId}`)
  );
  expect(await job?.getState()).toBe("delayed");
  expect(job).toMatchObject({
    data: { notificationId },
    name: "cleanup-published-notification",
    opts: { delay: 15 * 60 * 1000, removeOnComplete: 1000, removeOnFail: 5000 },
  });
  await job?.remove();
});

test("maintenance registers the published-notification and credential-account heal schedulers", async () => {
  await registerMaintenanceSchedulers();
  expect(
    await maintenance.getJobScheduler("cleanup-published-notifications")
  ).toMatchObject({ every: 5 * 60 * 1000 });
  expect(
    await maintenance.getJobScheduler("heal-credential-accounts")
  ).toMatchObject({ every: 60 * 60 * 1000 });
});

test("message search retries deduplicate by stable BullMQ job IDs", async () => {
  const outboxId = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  await Promise.all([
    enqueueMessageSearchOutbox(outboxId),
    enqueueMessageSearchOutbox(outboxId),
  ]);
  await enqueueMessageSearchBackfill(conversationId, messageId);
  await enqueueMessageSearchCount(requestId);

  const live = getQueue(MESSAGE_SEARCH_LIVE_QUEUE);
  const liveJob = await live.getJob(`dm-search-${outboxId}`);
  const backfill = await getQueue(MESSAGE_SEARCH_BACKFILL_QUEUE).getJob(
    `dm-search-backfill-${conversationId}-${messageId}`
  );
  const count = await getQueue(MESSAGE_SEARCH_COUNT_QUEUE).getJob(
    `dm-search-count-${requestId}`
  );
  expect(liveJob).toMatchObject({
    data: { outboxId },
    name: "index-message-outbox",
  });
  const pending = await live.getJobs(["waiting", "prioritized", "delayed"]);
  expect(pending.filter((job) => job.data.outboxId === outboxId)).toHaveLength(
    1
  );
  expect(backfill).toMatchObject({
    data: { conversationId },
    name: "index-conversation-search-backfill",
  });
  expect(count).toMatchObject({
    data: { requestId },
    name: "count-conversation-search",
  });
  await Promise.all([liveJob?.remove(), backfill?.remove(), count?.remove()]);
});
