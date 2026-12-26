import { afterAll, afterEach, expect, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MEDIA_PROCESS_QUEUE,
  MEDIA_SCAN_QUEUE,
  prisma,
  toPrismaDateTime,
} from "@asm/db";
import { MEDIA_PIPELINE_VERSION } from "@asm/media";
import sharp from "sharp";

import { workerEnv } from "../../runtime/env";
import { getS3 } from "../../storage/s3";
import { withStorageRequests } from "../../test-support/object-storage";
import { STORAGE_INTEGRITY_GRACE_MS, storageIntegritySweep } from "./index";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run storage integrity tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
const fixtureIds = new Set<string>();
const storage = getS3();
const processQueue = getQueue(MEDIA_PROCESS_QUEUE);
const scanQueue = getQueue(MEDIA_SCAN_QUEUE);
const verified = {
  checked: 1,
  healed: 0,
  repointed: 0,
  republished: 0,
  retired: 0,
};
const unchanged = { ...verified, checked: 0 };

async function createMedia(
  options: {
    id?: string;
    published?: boolean;
    legacy?: boolean;
    retained?: boolean;
    customThumbnail?: boolean;
    thumbnail?: boolean;
  } = {}
) {
  const id = options.id ?? crypto.randomUUID();
  fixtureIds.add(id);
  const key = options.legacy ? `media/${id}/legacy.bin` : "";
  const publishedKey =
    options.published === false ? null : `media/${id}/published.bin`;
  const originalKey = options.retained ? `quarantine/${id}/original.bin` : null;
  const customThumbnailKey = options.customThumbnail
    ? `media/${id}/custom.bin`
    : null;
  const thumbnailKey = options.thumbnail ? `media/${id}/thumbnail.bin` : null;
  await tables.PostMedia.create({
    _type: "IMAGE",
    createdAt: toPrismaDateTime(
      new Date(Date.now() - STORAGE_INTEGRITY_GRACE_MS * 2)
    ),
    customThumbnailKey,
    id,
    key,
    mimeType: "image/png",
    originalKey,
    publishedKey,
    status: "READY",
    thumbnailKey,
    url: "",
  });
  return {
    customThumbnailKey,
    id,
    key,
    originalKey,
    publishedKey,
    row: () => tables.PostMedia.where({ id }).first(),
    thumbnailKey,
  };
}

async function put(key: string | null, bytes: string | Buffer = "fixture") {
  if (!key) {
    throw new Error("Expected a fixture key");
  }
  await storage.write(key, bytes);
}

async function addDerivative(
  mediaId: string,
  key: string,
  pipelineVersion = MEDIA_PIPELINE_VERSION
) {
  await tables.PostMediaDerivatives.create({
    key,
    kind: "poster",
    mediaId,
    mimeType: "image/webp",
    pipelineVersion,
    variant: "default",
  });
}

async function jobs(queue: typeof processQueue, id: string) {
  const pending = await queue.getJobs(["waiting", "prioritized", "delayed"]);
  return pending.filter((job) => job.data.mediaId === id);
}

afterEach(async () => {
  await tables.PostMedia.where((media) =>
    media.id.in([...fixtureIds])
  ).deleteAndCount();
  fixtureIds.clear();
});

afterAll(async () => {
  await closeQueueConnections();
  await closePrisma();
});

test("repairs a legacy WebP header, repoints the row and preserves the damaged original", async () => {
  const fixture = await createMedia();
  const original = await sharp({
    create: { background: "red", channels: 3, height: 20, width: 30 },
  })
    .webp()
    .toBuffer();
  const damaged = Buffer.from(original);
  damaged.writeUInt32LE(damaged.length - 20, 8);
  const key = `media/${fixture.id}/original.webp`;
  await put(key, damaged);
  await tables.PostMedia.where({ id: fixture.id }).updateFirst({
    key,
    publishedKey: key,
  });
  expect(await storageIntegritySweep()).toEqual({
    ...unchanged,
    healed: 1,
    repointed: 1,
  });
  const row = await fixture.row();
  const repaired = row?.publishedKey ?? "";
  expect(repaired).toStartWith(`media/${fixture.id}/original-`);
  expect(row?.key).toBe(repaired);
  expect(Buffer.from(await storage.file(repaired).arrayBuffer())).toEqual(
    original
  );
  expect(Buffer.from(await storage.file(key).arrayBuffer())).toEqual(damaged);
  expect(await jobs(processQueue, fixture.id)).toHaveLength(1);
});

test("verifies a healthy source, derivative, and custom cover without altering them", async () => {
  const fixture = await createMedia({ customThumbnail: true });
  const poster = `media/${fixture.id}/poster.webp`;
  await addDerivative(fixture.id, poster);
  await Promise.all([
    put(fixture.publishedKey),
    put(poster),
    put(fixture.customThumbnailKey),
  ]);
  const before = await fixture.row();
  expect(await storageIntegritySweep()).toEqual(verified);
  expect(await fixture.row()).toEqual(before);
  expect(await jobs(processQueue, fixture.id)).toEqual([]);
  expect(await jobs(scanQueue, fixture.id)).toEqual([]);
});

test.each(["derivative", "thumbnail"] as const)(
  "queues processing to rebuild a missing %s",
  async (kind) => {
    const fixture = await createMedia({ thumbnail: kind === "thumbnail" });
    await put(fixture.publishedKey);
    if (kind === "derivative") {
      await addDerivative(fixture.id, `media/${fixture.id}/missing.webp`);
    }
    expect(await storageIntegritySweep()).toEqual({ ...verified, healed: 1 });
    expect(await jobs(processQueue, fixture.id)).toHaveLength(1);
    expect(await jobs(scanQueue, fixture.id)).toEqual([]);
  }
);

test("checks a shared thumbnail and derivative key only once", async () => {
  const fixture = await createMedia({ thumbnail: true });
  await put(fixture.publishedKey);
  await put(fixture.thumbnailKey);
  await addDerivative(fixture.id, fixture.thumbnailKey ?? "");
  let thumbnailRequests = 0;
  const result = await withStorageRequests((request) => {
    if (request.url.endsWith(fixture.thumbnailKey ?? "")) {
      thumbnailRequests += 1;
    }
    return Promise.resolve();
  }, storageIntegritySweep);
  expect(result).toEqual(verified);
  expect(thumbnailRequests).toBe(1);
});

test("reports a missing old derivative without rebuilding it", async () => {
  const fixture = await createMedia();
  await put(fixture.publishedKey);
  await addDerivative(fixture.id, `media/${fixture.id}/old.webp`, "retired");
  expect(await storageIntegritySweep()).toEqual(verified);
  expect(await jobs(processQueue, fixture.id)).toEqual([]);
});

test("clears a confirmed missing custom cover without scheduling processing", async () => {
  const fixture = await createMedia({ customThumbnail: true });
  await put(fixture.publishedKey);
  expect(await storageIntegritySweep()).toEqual({ ...verified, repointed: 1 });
  expect(await fixture.row()).toMatchObject({ customThumbnailKey: null });
  expect(await jobs(processQueue, fixture.id)).toEqual([]);
});

test("leaves a replacement custom cover installed during a probe", async () => {
  const fixture = await createMedia({ customThumbnail: true });
  await put(fixture.publishedKey);
  const replacement = `media/${fixture.id}/replacement.png`;
  await put(replacement);
  let replaced = false;
  const result = await withStorageRequests(async (request) => {
    if (!replaced && request.url.endsWith(fixture.customThumbnailKey ?? "")) {
      replaced = true;
      await tables.PostMedia.where({ id: fixture.id }).updateFirst({
        customThumbnailKey: replacement,
      });
    }
  }, storageIntegritySweep);
  expect(result).toEqual(verified);
  expect(replaced).toBe(true);
  expect(await fixture.row()).toMatchObject({
    customThumbnailKey: replacement,
  });
});

test.each(["publishedKey", "customThumbnailKey"] as const)(
  "a real miss followed by a hit preserves %s",
  async (field) => {
    const fixture = await createMedia({
      customThumbnail: field === "customThumbnailKey",
    });
    if (field === "customThumbnailKey") {
      await put(fixture.publishedKey);
    }
    let probes = 0;
    const key = fixture[field];
    const result = await withStorageRequests(async (request) => {
      if (request.url.endsWith(key ?? "")) {
        probes += 1;
        if (probes === 2) {
          await put(key);
        }
      }
    }, storageIntegritySweep);
    expect(result).toEqual(verified);
    expect(probes).toBe(2);
    expect(await fixture.row()).toMatchObject({ [field]: key });
  }
);

test.each(["publishedKey", "customThumbnailKey"] as const)(
  "a denied confirming read is inconclusive for %s",
  async (field) => {
    const fixture = await createMedia({
      customThumbnail: field === "customThumbnailKey",
    });
    if (field === "customThumbnailKey") {
      await put(fixture.publishedKey);
    }
    let probes = 0;
    const result = await withStorageRequests((request, headers) => {
      if (request.url.endsWith(fixture[field] ?? "")) {
        probes += 1;
        if (probes === 2) {
          headers.delete("authorization");
        }
      }
      return Promise.resolve();
    }, storageIntegritySweep);
    expect(result).toEqual(unchanged);
    expect(probes).toBe(2);
    expect(await fixture.row()).toMatchObject({
      [field]: fixture[field],
      failureCode: null,
      status: "READY",
    });
    expect(await jobs(processQueue, fixture.id)).toEqual([]);
  }
);

test.each(["served source", "retained upload", "derivative"] as const)(
  "a storage access denial leaves an unreadable %s untouched",
  async (object) => {
    const fixture = await createMedia({
      retained: object === "retained upload",
    });
    const derivativeKey = `media/${fixture.id}/poster.webp`;
    if (object === "derivative") {
      await put(fixture.publishedKey);
      await put(derivativeKey);
      await addDerivative(fixture.id, derivativeKey);
    }
    const keys = {
      derivative: derivativeKey,
      "retained upload": fixture.originalKey,
      "served source": fixture.publishedKey,
    };
    const key = keys[object];
    const result = await withStorageRequests((request, headers) => {
      if (request.url.endsWith(key ?? "")) {
        headers.delete("authorization");
      }
      return Promise.resolve();
    }, storageIntegritySweep);
    expect(result).toEqual(unchanged);
    expect(await fixture.row()).toMatchObject({
      failureCode: null,
      status: "READY",
    });
    expect(await jobs(scanQueue, fixture.id)).toEqual([]);
    expect(await jobs(processQueue, fixture.id)).toEqual([]);
  }
);

test.each(["legacy", "quarantine"] as const)(
  "republishes a missing served object from a surviving %s copy",
  async (copy) => {
    const fixture = await createMedia({
      legacy: true,
      retained: copy === "quarantine",
    });
    const survivor = copy === "quarantine" ? fixture.originalKey : fixture.key;
    await put(survivor);
    expect(await storageIntegritySweep()).toEqual({
      ...unchanged,
      republished: 1,
    });
    expect(await fixture.row()).toMatchObject({
      key: "",
      originalKey: survivor,
      publishedKey: null,
      status: "QUARANTINED",
    });
    expect(await jobs(scanQueue, fixture.id)).toHaveLength(1);
    expect(await jobs(processQueue, fixture.id)).toEqual([]);
  }
);

test("retires a row only after confirming no surviving copy and continues checking other rows", async () => {
  const missing = await createMedia({ legacy: true, retained: true });
  const healthy = await createMedia();
  await put(healthy.publishedKey);
  expect(await storageIntegritySweep()).toEqual({ ...verified, retired: 1 });
  expect(await missing.row()).toMatchObject({
    failureCode: "storage-missing",
    status: "FAILED",
  });
  expect(await healthy.row()).toMatchObject({
    failureCode: null,
    status: "READY",
  });
  expect(await jobs(scanQueue, missing.id)).toEqual([]);
});

test("skips rows with no resolvable object key", async () => {
  const fixture = await createMedia({ published: false });
  expect(await storageIntegritySweep()).toEqual(unchanged);
  expect(await fixture.row()).toMatchObject({
    failureCode: null,
    status: "READY",
  });
});

test("the kill switch suppresses repairs", async () => {
  const fixture = await createMedia();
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
    expect(await storageIntegritySweep()).toEqual(unchanged);
    expect(await fixture.row()).toMatchObject({ status: "READY" });
  } finally {
    Object.defineProperty(workerEnv, "BACKFILL_ENABLED", descriptor);
  }
});

test("a full batch advances the cursor, then wraps after reaching the end", async () => {
  const first = await createMedia({ id: "integrity-cursor-1" });
  const second = await createMedia({ id: "integrity-cursor-2" });
  await Promise.all([put(first.publishedKey), put(second.publishedKey)]);
  const previous = process.env.MEDIA_INTEGRITY_BATCH;
  process.env.MEDIA_INTEGRITY_BATCH = "1";
  try {
    expect(await storageIntegritySweep()).toEqual(verified);
    await storage.delete(second.publishedKey ?? "");
    expect(await storageIntegritySweep()).toEqual({ ...unchanged, retired: 1 });
    expect(await storageIntegritySweep()).toEqual(unchanged);
    expect(await storageIntegritySweep()).toEqual(verified);
  } finally {
    if (previous === undefined) {
      delete process.env.MEDIA_INTEGRITY_BATCH;
    } else {
      process.env.MEDIA_INTEGRITY_BATCH = previous;
    }
  }
});
