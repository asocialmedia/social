import { afterAll, afterEach, expect, spyOn, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MEDIA_PROCESS_QUEUE,
  MEDIA_SCAN_QUEUE,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { workerEnv } from "../../runtime/env";
import { DERIVED_HEAL_GRACE_MS, derivedHealSweep } from "./index";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run derived heal tests with bun run test --integration.");
}

const processQueue = getQueue(MEDIA_PROCESS_QUEUE);
const scanQueue = getQueue(MEDIA_SCAN_QUEUE);
const fixtureIds = new Set<string>();

async function createMedia(
  options: {
    age?: number;
    processingAge?: number;
    kind?: "DOCUMENT" | "IMAGE" | "VIDEO";
    source?: string | null;
    pipelineVersion?: string | null;
    publishedKey?: string | null;
    status?: "QUARANTINED" | "READY" | "SCANNING";
  } = {}
) {
  const {
    age = DERIVED_HEAL_GRACE_MS * 2,
    processingAge = age,
    kind = "IMAGE",
    source = "quarantine",
    pipelineVersion = null,
    publishedKey = null,
    status = "READY",
  } = options;
  const id = crypto.randomUUID();
  fixtureIds.add(id);
  await prisma.orm.public.PostMedia.create({
    _type: kind,
    createdAt: toPrismaDateTime(new Date(Date.now() - age)),
    id,
    mimeType: "image/png",
    originalKey: source ? `${source}/${id}/original` : null,
    pipelineVersion,
    processedAt: toPrismaDateTime(new Date(Date.now() - processingAge)),
    publishedKey,
    status,
    url: "",
  });
  return id;
}

async function scansFor(id: string) {
  const pending = await scanQueue.getJobs([
    "waiting",
    "prioritized",
    "delayed",
  ]);
  return pending.filter((job) => job.data.mediaId === id);
}

afterEach(async () => {
  await prisma.orm.public.PostMedia.where((row) =>
    row.id.in([...fixtureIds])
  ).deleteAndCount();
  fixtureIds.clear();
});

afterAll(async () => {
  redis.disconnect();
  await closeQueueConnections();
  await closePrisma();
});

test("heals old READY media with zero derivatives and leaves fresh uploads, documents and complete rows alone", async () => {
  expect(DERIVED_HEAL_GRACE_MS).toBeGreaterThanOrEqual(60 * 60 * 1000);
  const stranded = await createMedia({ kind: "VIDEO" });
  const freshUpload = await createMedia({ age: 10_000 });
  const freshPublish = await createMedia({ processingAge: 10_000 });
  const document = await createMedia({ kind: "DOCUMENT" });
  const withDerivative = await createMedia();
  await prisma.orm.public.PostMediaDerivatives.create({
    key: "derived/fixture",
    kind: "poster",
    mediaId: withDerivative,
    mimeType: "image/png",
    pipelineVersion: "2",
  });
  expect(await derivedHealSweep()).toEqual({ enqueued: 1 });
  expect(await processQueue.getJob(`process-${stranded}`)).toMatchObject({
    data: { mediaId: stranded },
  });
  const otherJobs = await Promise.all(
    [freshUpload, freshPublish, document, withDerivative].map((id) =>
      processQueue.getJob(`process-${id}`)
    )
  );
  expect(otherJobs).toEqual([undefined, undefined, undefined, undefined]);
});

test("rescues stranded quarantine and legacy sources, with unique scan job IDs", async () => {
  const candidates = await Promise.all([
    createMedia({ status: "QUARANTINED" }),
    createMedia({ source: "media", status: "QUARANTINED" }),
    createMedia({
      pipelineVersion: "2",
      source: "media",
      status: "QUARANTINED",
    }),
  ]);
  const skipped = await Promise.all([
    createMedia({ source: null, status: "QUARANTINED" }),
    createMedia({ status: "SCANNING" }),
    createMedia({
      pipelineVersion: "2",
      publishedKey: "media/published",
      status: "QUARANTINED",
    }),
    createMedia({ age: 10_000, status: "QUARANTINED" }),
  ]);
  expect(await derivedHealSweep()).toEqual({ enqueued: candidates.length });
  const jobs = await Promise.all(candidates.map(scansFor));
  for (const [index, id] of candidates.entries()) {
    expect(jobs[index]).toHaveLength(1);
    expect(jobs[index]?.[0]?.id).toStartWith(`scan-${id}-heal-`);
  }
  expect(await Promise.all(skipped.map(scansFor))).toEqual([[], [], [], []]);
});

test.each(["process", "scan"] as const)(
  "a Redis error on one %s job does not strand other rows",
  async (kind) => {
    const age = DERIVED_HEAL_GRACE_MS * 2;
    const status = kind === "process" ? "READY" : "QUARANTINED";
    const refused = await createMedia({ age: age + 1000, status });
    const healthy = await createMedia({ age, status });
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now);
    const badKey =
      kind === "process"
        ? processQueue.toKey(`process-${refused}`)
        : scanQueue.toKey(`scan-${refused}-heal-${now}`);
    await redis.set(badKey, "not a BullMQ job hash");
    try {
      expect(await derivedHealSweep()).toEqual({ enqueued: 1 });
    } finally {
      clock.mockRestore();
      await redis.del(badKey);
    }
    if (kind === "process") {
      expect(await processQueue.getJob(`process-${healthy}`)).toBeDefined();
      expect(await processQueue.getJob(`process-${refused}`)).toBeUndefined();
    } else {
      expect(await scansFor(healthy)).toHaveLength(1);
      expect(await scansFor(refused)).toEqual([]);
    }
  }
);

test("the backfill switch leaves stranded rows unqueued", async () => {
  const id = await createMedia();
  const descriptor = Object.getOwnPropertyDescriptor(
    workerEnv,
    "BACKFILL_ENABLED"
  );
  if (!descriptor) {
    throw new Error("Missing backfill configuration");
  }
  Object.defineProperty(workerEnv, "BACKFILL_ENABLED", {
    configurable: true,
    value: false,
  });
  try {
    expect(await derivedHealSweep()).toEqual({ enqueued: 0 });
    expect(await processQueue.getJob(`process-${id}`)).toBeUndefined();
  } finally {
    Object.defineProperty(workerEnv, "BACKFILL_ENABLED", descriptor);
  }
});
