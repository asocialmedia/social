import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";

import { closeQueueConnections, getQueue } from "../queue";
import {
  EXTERNAL_MEDIA_SAFETY_QUEUE,
  externalMediaSafetyInput,
  filterExternalMediaSafety,
  releaseExternalMediaSafetyClaim,
} from "./external-media-safety";
import { mediaSafetyPost } from "./external-media-safety-fixture";
import { getRedisClient, redis } from "./redis";
import { withoutRedis } from "./redis-integration-fixtures";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run external media safety tests with bun run test --integration."
  );
}

const queue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
const keys = new Set<string>();

function redisEvalArguments(args: unknown[]) {
  return args
    .flat()
    .filter(
      (argument) =>
        typeof argument === "string" ||
        typeof argument === "number" ||
        Buffer.isBuffer(argument)
    );
}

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
  const { input } = imageFixture("release");
  const admitted = imageFixture("new-capacity");
  const blocked = imageFixture("bounded");
  const queuedAt = Date.now();
  const bucket = `external:media-safety:admission:${Math.floor(queuedAt / 900_000)}`;
  const previous = await redis.get(bucket);
  try {
    await redis.set(`${input.key}:queued`, "current-owner", "EX", 60);
    await redis.set(bucket, "120", "EX", 60);
    await releaseExternalMediaSafetyClaim({
      ...input,
      owner: "old-owner",
      queuedAt,
    });
    expect(await redis.get(bucket)).toBe("120");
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
    expect(await redis.get(bucket)).toBe("119");
    await filterExternalMediaSafety([admitted.post]);
    expect(await queue.getJob(admitted.jobId)).toBeDefined();
    expect(await redis.get(bucket)).toBe("120");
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

test("a late claim after admission timeout is released without queuing stale work", async () => {
  const { post, input, jobId } = imageFixture("late-claim");
  const respond = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const delayed = spyOn(getRedisClient(), "eval").mockImplementation(
    async (script, ...args) => {
      const result = await redis.call(
        "EVAL",
        script,
        ...redisEvalArguments(args)
      );
      if (args[1] === `${input.key}:queued`) {
        if (String(script).includes("DECR")) {
          released.resolve();
        } else {
          await respond.promise;
        }
      }
      return result;
    }
  );
  try {
    expect(await filterExternalMediaSafety([post])).toEqual([]);
    expect(await redis.get(`${input.key}:queued`)).not.toBeNull();
    expect(await queue.getJob(jobId)).toBeUndefined();
    respond.resolve();
    await released.promise;
  } finally {
    respond.resolve();
    delayed.mockRestore();
  }
  expect(await redis.get(`${input.key}:queued`)).toBeNull();
  await filterExternalMediaSafety([post]);
  expect(await queue.getJob(jobId)).toBeDefined();
});

test("a BullMQ addition completing after the admission deadline keeps its claim", async () => {
  const { post, input, jobId } = imageFixture("late-add");
  const proceed = Promise.withResolvers<undefined>();
  const added = Promise.withResolvers<undefined>();
  const addJob = queue.add.bind(queue);
  const delayed = spyOn(queue, "add").mockImplementation(async (...args) => {
    await proceed.promise;
    const job = await addJob(...args);
    added.resolve();
    return job;
  });
  try {
    expect(await filterExternalMediaSafety([post])).toEqual([]);
    expect(await redis.get(`${input.key}:queued`)).not.toBeNull();
    expect(await queue.getJob(jobId)).toBeUndefined();
    proceed.resolve();
    await added.promise;
    const job = await queue.getJob(jobId);
    expect(job?.data.owner).toBeDefined();
    expect(await redis.get(`${input.key}:queued`)).toBe(job?.data.owner);
  } finally {
    proceed.resolve();
    delayed.mockRestore();
  }
});

test("a Redis rejection during BullMQ add releases the claim and allows retry", async () => {
  const { post, input, jobId } = imageFixture("failed-add");
  const counter = queue.toKey("id");
  const previous = await redis.get(counter);
  await redis.set(counter, "not-an-integer");
  try {
    expect(await filterExternalMediaSafety([post])).toEqual([]);
    expect(await redis.get(`${input.key}:queued`)).toBeNull();
    expect(await queue.getJob(jobId)).toBeUndefined();
  } finally {
    await (previous === null
      ? redis.del(counter)
      : redis.set(counter, previous));
  }
  await filterExternalMediaSafety([post]);
  expect(await queue.getJob(jobId)).toBeDefined();
});

test("Redis errors after writing the claim are cleaned up before retry", async () => {
  const { post, input, jobId } = imageFixture("lost-acknowledgement");
  const rejectedReply = spyOn(getRedisClient(), "eval").mockImplementation(
    (script, ...args) =>
      redis.call(
        "EVAL",
        args[1] === `${input.key}:queued` && String(script).includes("INCR")
          ? String(script).replace(
              /return 1$/,
              "return redis.error_reply('ERR test failure after claim write')"
            )
          : script,
        ...redisEvalArguments(args)
      )
  );
  try {
    expect(await filterExternalMediaSafety([post])).toEqual([]);
    expect(await redis.get(`${input.key}:queued`)).toBeNull();
    expect(await queue.getJob(jobId)).toBeUndefined();
  } finally {
    rejectedReply.mockRestore();
  }
  await filterExternalMediaSafety([post]);
  expect(await queue.getJob(jobId)).toBeDefined();
});

test("a release with a stale owner leaves the current admission intact", async () => {
  const { post, input, jobId } = imageFixture("lost-acknowledgement");
  await filterExternalMediaSafety([post]);
  const owner = await redis.get(`${input.key}:queued`);
  expect(owner).not.toBeNull();
  // Releasing with a stale owner must not free another admission's claim.
  await releaseExternalMediaSafetyClaim({
    key: input.key,
    owner: "stale-owner",
    queuedAt: Date.now(),
  });
  expect(await redis.get(`${input.key}:queued`)).toBe(owner);
  // Releasing with the owning admission cleans up exactly its own claim.
  await releaseExternalMediaSafetyClaim({
    key: input.key,
    owner: owner ?? "",
    queuedAt: Date.now(),
  });
  expect(await redis.get(`${input.key}:queued`)).toBeNull();
  expect(await queue.getJob(jobId)).toBeDefined();
});

test("enqueueLimit skips text, cached, and already-queued posts before capping new work", async () => {
  const safe = imageFixture("limit-safe");
  const alreadyQueued = imageFixture("limit-queued");
  const firstFresh = imageFixture("limit-fresh-1");
  const secondFresh = imageFixture("limit-fresh-2");
  const text = mediaSafetyPost("limit-text", false);

  await redis.set(safe.input.key, "safe", "EX", 60);
  await filterExternalMediaSafety([alreadyQueued.post]);

  const result = await filterExternalMediaSafety(
    [text, safe.post, alreadyQueued.post, firstFresh.post, secondFresh.post],
    { enqueueLimit: 1 }
  );
  expect(result).toEqual([text, safe.post]);
  expect(await queue.getJob(firstFresh.jobId)).toBeDefined();
  expect(await queue.getJob(secondFresh.jobId)).toBeUndefined();
});

test("a large read leaves room for other safety callers", async () => {
  const posts = Array.from(
    { length: 20 },
    (_, i) => imageFixture(`bounded-${i}`).post
  );
  expect(await filterExternalMediaSafety(posts)).toEqual([]);
  expect(await queue.getWaitingCount()).toBe(12);
});

test("a saturated safety queue keeps unverified media hidden without adding jobs", async () => {
  const count = spyOn(queue, "getWaitingCount").mockResolvedValue(120);
  try {
    const { post, jobId } = imageFixture("saturation");
    expect(await filterExternalMediaSafety([post])).toEqual([]);
    expect(await queue.getJob(jobId)).toBeUndefined();
  } finally {
    count.mockRestore();
  }
});

test("image promotions remain readable outside feeds regardless of explicit preferences", async () => {
  const { input, post } = imageFixture("image-offer");
  await redis.set(input.key, "safe-promotion", "EX", 60);
  expect(await filterExternalMediaSafety([post])).toEqual([post]);
  const results = await Promise.all(
    [false, true].map((includeExplicit) =>
      filterExternalMediaSafety([post], { feed: true, includeExplicit })
    )
  );
  expect(results).toEqual([[], []]);
});

test("a pre-OCR safe verdict cannot bypass reassessment or reuse the old job ID", async () => {
  const { post, input, jobId } = imageFixture("legacy");
  const legacyId = createHash("sha256")
    .update(JSON.stringify({ images: input.images, text: input.text }))
    .digest("hex");
  const legacyKey = `external:media-safety:v1:${legacyId}`;
  await redis.set(legacyKey, "safe", "EX", 60);
  try {
    expect(jobId).not.toBe(legacyId);
    expect(await filterExternalMediaSafety([post], { feed: true })).toEqual([]);
    const job = await queue.getJob(jobId);
    expect(job?.data.key).toBe(input.key);
  } finally {
    await redis.del(legacyKey);
  }
});
