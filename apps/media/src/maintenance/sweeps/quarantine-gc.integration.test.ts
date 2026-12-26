import { afterAll, afterEach, expect, spyOn, test } from "bun:test";

import { closePrisma, prisma, toPrismaDateTime } from "@asm/db";

import * as env from "../../runtime/env";
import { getS3, objectExists } from "../../storage/s3";
import { withStorageRequests } from "../../test-support/object-storage";
import { quarantineGcSweep } from "./index";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run quarantine GC tests with bun run test --integration.");
}

const { keys } = env;
const fixtureIds = new Set<string>();

async function upload(
  options: {
    ageDays?: number;
    originalPrefix?: string | null;
    pipelineVersion?: string | null;
    publishedKey?: string | null;
    size?: number;
  } = {}
) {
  const {
    ageDays = 31,
    originalPrefix = "quarantine",
    pipelineVersion = "2",
    publishedKey = "media/published.png",
    size = 1234,
  } = options;
  const id = crypto.randomUUID();
  fixtureIds.add(id);
  const originalKey = originalPrefix
    ? `${originalPrefix}/${id}/original.png`
    : null;
  await prisma.orm.public.PostMedia.create({
    _type: "IMAGE",
    id,
    mimeType: "image/png",
    originalKey,
    pipelineVersion,
    processedAt: toPrismaDateTime(new Date(Date.now() - ageDays * 86_400_000)),
    publishedKey,
    size,
    status: "READY",
    url: "",
  });
  if (originalKey) {
    await getS3().write(originalKey, Buffer.alloc(size));
  }
  return {
    originalKey,
    row: () => prisma.orm.public.PostMedia.first({ id }),
  };
}

afterEach(async () => {
  await prisma.orm.public.PostMedia.where((row) =>
    row.id.in([...fixtureIds])
  ).deleteAndCount();
  fixtureIds.clear();
});
afterAll(closePrisma);

async function withRetentionConfig(
  overrides: Partial<
    Pick<
      typeof keys,
      "MEDIA_ORIGINAL_RETENTION_DAYS" | "MEDIA_PRESERVE_ORIGINALS"
    >
  >,
  run: () => Promise<void>
) {
  const descriptors = Object.getOwnPropertyDescriptors(keys);
  for (const [key, value] of Object.entries(overrides)) {
    Object.defineProperty(keys, key, { configurable: true, value });
  }
  try {
    await run();
  } finally {
    Object.defineProperties(keys, descriptors);
  }
}

test("clears expired originals and counts bytes without touching new, legacy, unprocessed, or already cleaned rows", async () => {
  const expired = await upload();
  const fresh = await upload({ ageDays: 29 });
  const legacy = await upload({
    originalPrefix: "media",
    pipelineVersion: null,
  });
  const unpublished = await upload({ publishedKey: null });
  const cleaned = await upload({ originalPrefix: null });
  await withRetentionConfig(
    { MEDIA_ORIGINAL_RETENTION_DAYS: "30", MEDIA_PRESERVE_ORIGINALS: "0" },
    async () => {
      expect(await quarantineGcSweep()).toEqual({
        deletedObjects: 1,
        reclaimedBytes: 1234,
      });
    }
  );
  expect(await expired.row()).toMatchObject({ originalKey: null });
  expect(await objectExists(expired.originalKey ?? "")).toBe(false);
  for (const fixture of [fresh, legacy, unpublished]) {
    const row = await fixture.row();
    expect(row?.originalKey).toBe(fixture.originalKey);
    // oxlint-disable-next-line no-await-in-loop -- Verify each retained storage object.
    expect(await objectExists(fixture.originalKey ?? "")).toBe(true);
  }
  expect(await cleaned.row()).toMatchObject({ originalKey: null });
});

test("continues past a denied S3 deletion, then retries the untouched row", async () => {
  const denied = await upload({ size: 100 });
  const allowed = await upload({ size: 250 });
  await withRetentionConfig(
    { MEDIA_ORIGINAL_RETENTION_DAYS: "30", MEDIA_PRESERVE_ORIGINALS: "0" },
    async () => {
      const partial = await withStorageRequests((request, headers) => {
        if (
          request.method === "DELETE" &&
          request.url.endsWith(denied.originalKey ?? "")
        ) {
          headers.delete("authorization");
        }
        return Promise.resolve();
      }, quarantineGcSweep);
      expect(partial).toEqual({ deletedObjects: 1, reclaimedBytes: 250 });
      expect(await objectExists(denied.originalKey ?? "")).toBe(true);
      expect(await denied.row()).toMatchObject({
        originalKey: denied.originalKey,
      });
      expect(await objectExists(allowed.originalKey ?? "")).toBe(false);
      expect(await allowed.row()).toMatchObject({ originalKey: null });
      expect(await quarantineGcSweep()).toEqual({
        deletedObjects: 1,
        reclaimedBytes: 100,
      });
    }
  );
});

test("preservation mode leaves expired originals in storage", async () => {
  const fixture = await upload();
  await withRetentionConfig(
    { MEDIA_ORIGINAL_RETENTION_DAYS: "30", MEDIA_PRESERVE_ORIGINALS: "1" },
    async () => {
      expect(await quarantineGcSweep()).toEqual({
        deletedObjects: 0,
        reclaimedBytes: 0,
      });
    }
  );
  expect(await objectExists(fixture.originalKey ?? "")).toBe(true);
  expect(await fixture.row()).toMatchObject({
    originalKey: fixture.originalKey,
  });
});

test("a resolved zero retention window bypasses the sweep", async () => {
  const fixture = await upload();
  const limits = env.resolveWorkerMediaLimits();
  const override = spyOn(env, "resolveWorkerMediaLimits").mockReturnValue({
    ...limits,
    originalRetentionDays: 0,
  });
  try {
    await withRetentionConfig({ MEDIA_PRESERVE_ORIGINALS: "0" }, async () => {
      expect(await quarantineGcSweep()).toEqual({
        deletedObjects: 0,
        reclaimedBytes: 0,
      });
    });
    expect(await objectExists(fixture.originalKey ?? "")).toBe(true);
    expect(await fixture.row()).toMatchObject({
      originalKey: fixture.originalKey,
    });
  } finally {
    override.mockRestore();
  }
});
