import { afterAll, afterEach, expect, test } from "bun:test";

import {
  closeQueueConnections,
  EXTERNAL_MEDIA_SAFETY_QUEUE,
  externalMediaSafetyInput,
  getQueue,
  redis,
  releaseExternalMediaSafetyClaim,
} from "@asm/db";
import { externalPostSchema } from "@asm/protocols/discovery";

import { warmExternalMediaSafety } from "./warm-external-media-safety";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run external media warmup tests with bun run test --integration."
  );
}

const scope = "asm:protocols:{inventory:v2}";
const queue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
const stored = new Set<string>();
const jobIds = new Set<string>();

function createSnapshot(
  id: string,
  kind: "image" | "video" | "text",
  labels: string[] = []
) {
  return JSON.stringify({
    author: {
      displayName: "Author",
      handle: "author.bsky.social",
      id: "did:plc:author",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/did:plc:author",
    },
    createdAt: new Date().toISOString(),
    id,
    indexedAt: new Date().toISOString(),
    labels,
    languages: ["en"],
    media:
      kind === "text"
        ? []
        : [
            {
              alt: "Fixture",
              type: kind,
              url: `https://example.test/${id.split("/").at(-1)}`,
            },
          ],
    revision: "cid",
    segments: [{ text: "Example" }],
    source: "bluesky",
    text: "Example",
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: "https://bsky.app/profile/did:plc:author/post/example",
  });
}

async function inventoryPost(
  kind: "image" | "video" | "text",
  options: { age?: number; labels?: string[]; malformed?: boolean } = {}
) {
  const id = `at://did:plc:author/app.bsky.feed.post/${crypto.randomUUID()}`;
  const raw = createSnapshot(id, kind, options.labels);
  await redis.zadd(`${scope}:time`, Date.now() - (options.age ?? 0), id);
  await redis.hset(
    `${scope}:posts`,
    id,
    options.malformed ? "invalid JSON" : raw
  );
  stored.add(id);
  const { key } = externalMediaSafetyInput(
    externalPostSchema.parse(JSON.parse(raw))
  );
  const jobId = key.split(":").at(-1) ?? "";
  jobIds.add(jobId);
  return jobId;
}

afterEach(async () => {
  if (stored.size) {
    await redis.zrem(`${scope}:time`, ...stored);
    await redis.hdel(`${scope}:posts`, ...stored);
  }
  await Promise.all(
    [...jobIds].map(async (id) => {
      const job = await queue.getJob(id);
      if (job) {
        await releaseExternalMediaSafetyClaim(job.data);
        await job.remove();
      }
    })
  );
  stored.clear();
  jobIds.clear();
});

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
});

test("videos queue ahead of still images while old, malformed and text-only rows never enter the queue", async () => {
  const video = await inventoryPost("video", { age: 1000 });
  const image = await inventoryPost("image");
  await inventoryPost("image", { malformed: true });
  await inventoryPost("text");
  await inventoryPost("image", { age: 121_000 });
  await warmExternalMediaSafety();
  const pending = await queue.getJobs(["waiting"], 0, -1, true);
  expect(
    pending.map((job) => job.id).filter((id) => jobIds.has(id ?? ""))
  ).toEqual([video, image]);
});

test("an empty verified inventory does not queue assessments", async () => {
  const before = await queue.getWaitingCount();
  await warmExternalMediaSafety();
  expect(await queue.getWaitingCount()).toBe(before);
});

test("adult labels leave only unlabelled media in the background assessment queue", async () => {
  const adult = await inventoryPost("video", { labels: ["porn"] });
  const unlabelled = await inventoryPost("video");
  await warmExternalMediaSafety();
  expect(await queue.getJob(adult)).toBeUndefined();
  expect(await queue.getJob(unlabelled)).toBeDefined();
});
