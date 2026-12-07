import { afterAll, afterEach, expect, test } from "bun:test";

import { closeQueueConnections, getQueue } from "../queue";
import {
  EXTERNAL_MEDIA_SAFETY_QUEUE,
  externalMediaSafetyInput,
  filterExternalMediaSafety,
  releaseExternalMediaSafetyClaim,
} from "./external-media-safety";
import { mediaSafetyPost } from "./external-media-safety-fixture";
import { redis } from "./redis";
import { withoutRedis } from "./redis-integration-fixtures";

const queue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
const keys = new Set<string>();

function imageFixture(label: string) {
  const post = mediaSafetyPost(`${label}-${crypto.randomUUID()}`);
  const input = externalMediaSafetyInput(post);
  keys.add(input.key);
  return { input, jobId: input.key.split(":").at(-1) ?? "", post };
}

afterEach(async () => {
  const inputs = [...keys];
  keys.clear();
  await Promise.all(
    inputs.map(async (key) => {
      const job = await queue.getJob(key.split(":").at(-1) ?? "");
      if (job) {
        await releaseExternalMediaSafetyClaim(job.data);
        await job.remove();
      }
      await redis.del(key, `${key}:queued`);
    })
  );
});

afterAll(async () => {
  redis.disconnect();
  await closeQueueConnections();
});

test("unlabelled media queues one assessment until an explicit safe verdict releases it", async () => {
  const { post, jobId, input } = imageFixture("unknown");
  const text = mediaSafetyPost("text", false);
  expect(await filterExternalMediaSafety([post, text])).toEqual([text]);
  expect(await filterExternalMediaSafety([post])).toEqual([]);
  const job = await queue.getJob(jobId);
  expect(job).toMatchObject({
    data: { images: input.images, key: input.key },
    name: "assess",
  });
  expect(await redis.get(`${input.key}:queued`)).toBe(job?.data.owner);

  await redis.set(input.key, "safe", "EX", 60);
  expect(await filterExternalMediaSafety([post])).toEqual([post]);
  await redis.set(input.key, "explicit", "EX", 60);
  expect(await filterExternalMediaSafety([post])).toEqual([]);
});

test("a real Redis timeout preserves text and withholds quoted media", async () => {
  const { post } = imageFixture("quoted");
  const text = mediaSafetyPost("text", false);
  const quote = { ...mediaSafetyPost("parent", false), quote: post };
  const input = externalMediaSafetyInput(quote);
  expect(input.images).toHaveLength(1);
  const allowed = await withoutRedis(() =>
    filterExternalMediaSafety([text, quote])
  );
  expect(allowed).toEqual([text]);
  expect(await queue.getJob(input.key.split(":").at(-1) ?? "")).toBeUndefined();
});

test("cache-only checks admit text and verified media without enqueuing pending media", async () => {
  const safe = imageFixture("cleared");
  const pending = imageFixture("pending");
  const text = mediaSafetyPost("text", false);
  await redis.set(safe.input.key, "safe", "EX", 60);

  expect(
    await filterExternalMediaSafety([safe.post, pending.post, text], {
      enqueue: false,
    })
  ).toEqual([safe.post, text]);
  expect(await queue.getJob(pending.jobId)).toBeUndefined();
});

test("changed image references cannot reuse an earlier safe verdict", async () => {
  const { post, input } = imageFixture("first");
  const replacement = imageFixture("replacement");
  const edited = { ...post, media: replacement.post.media };
  await redis.set(input.key, "safe", "EX", 60);
  expect(await filterExternalMediaSafety([edited])).toEqual([]);
  expect(await queue.getJob(replacement.jobId)).toBeDefined();
});

test("completed assessments free capacity exactly once without releasing a newer claim", async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run admission capacity tests with bun run test --integration."
    );
  }
  const { input } = imageFixture("release");
  const admitted = imageFixture("new-capacity");
  const blocked = imageFixture("bounded");
  const queuedAt = Date.now();
  const bucket = `external:media-safety:admission:${Math.floor(queuedAt / 900_000)}`;
  const previous = await redis.get(bucket);
  try {
    await redis.set(`${input.key}:queued`, "current-owner", "EX", 60);
    await redis.set(bucket, "500", "EX", 60);
    await releaseExternalMediaSafetyClaim({
      ...input,
      owner: "old-owner",
      queuedAt,
    });
    expect(await redis.get(bucket)).toBe("500");
    expect(await redis.get(`${input.key}:queued`)).toBe("current-owner");

    await releaseExternalMediaSafetyClaim({
      ...input,
      owner: "current-owner",
      queuedAt,
    });
    await releaseExternalMediaSafetyClaim({
      ...input,
      owner: "current-owner",
      queuedAt,
    });
    expect(await redis.get(bucket)).toBe("499");
    await filterExternalMediaSafety([admitted.post]);
    expect(await queue.getJob(admitted.jobId)).toBeDefined();
    expect(await redis.get(bucket)).toBe("500");
    await filterExternalMediaSafety([blocked.post]);
    expect(await queue.getJob(blocked.jobId)).toBeUndefined();
  } finally {
    const job = await queue.getJob(admitted.jobId);
    await job?.remove();
    await (previous === null
      ? redis.del(bucket)
      : redis.set(bucket, previous, "EX", 900));
  }
});
