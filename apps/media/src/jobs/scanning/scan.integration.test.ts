import { afterAll, expect, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MEDIA_PROCESS_QUEUE,
  prisma,
  redis,
} from "@asm/db";
import { readMediaIdentityXmp } from "@asm/media";
import sharp from "sharp";

import { ClamAvUnavailableError } from "../../pipeline/scan/clamav";
import { workerEnv } from "../../runtime/env";
import { getS3, objectExists } from "../../storage/s3";
import { processMediaScan } from "./scan";

if (process.env.ASM_TEST_CONTAINERS !== "1" || !workerEnv.CLAMAV_HOST) {
  throw new Error("Run media scan tests with bun run test --integration.");
}

const png = await sharp({
  create: { background: "#abc", channels: 3, height: 256, width: 256 },
})
  .png()
  .toBuffer();
function overrideScanner(
  config: Partial<
    Pick<typeof workerEnv, "CLAMAV_HOST" | "CLAMAV_PORT" | "REQUIRE_CLAMAV">
  >
) {
  const descriptors = Object.getOwnPropertyDescriptors(workerEnv);
  for (const [key, value] of Object.entries(config)) {
    Object.defineProperty(workerEnv, key, { configurable: true, value });
  }
  return () => Object.defineProperties(workerEnv, descriptors);
}

const username = `scan-${crypto.randomUUID()}`;
const user = await prisma.orm.public.Users.create({
  displayName: "Scan fixture uploader",
  email: `${username}@example.test`,
  username,
});

const queue = getQueue(MEDIA_PROCESS_QUEUE);

async function createUpload(
  options: {
    bytes?: Buffer;
    mimeType?: string;
    omitObject?: boolean;
    publishedKey?: string;
    size?: number;
    status?: "DELETED" | "PROCESSING" | "QUARANTINED" | "READY" | "REJECTED";
  } = {}
) {
  const mediaId = crypto.randomUUID();
  const bytes = options.bytes ?? png;
  const originalKey = `quarantine/${mediaId}/fixture/original`;
  const mimeType = options.mimeType ?? "image/png";
  await prisma.orm.public.PostMedia.create({
    _type: mimeType.startsWith("video/") ? "VIDEO" : "IMAGE",
    claimedMime: mimeType,
    id: mediaId,
    mimeType,
    originalKey,
    pipelineVersion: "2",
    publishedKey: options.publishedKey,
    size: options.size ?? bytes.length,
    status: options.status ?? "QUARANTINED",
    url: "",
    userId: user.id,
  });
  if (!options.omitObject) {
    await getS3().write(originalKey, bytes);
  }
  return {
    job: { mediaId },
    originalKey,
    processJob: () => queue.getJob(`process-${mediaId}`),
    publishedObjects: async () => {
      const page = await getS3().list({ prefix: `media/${mediaId}/` });
      return page.contents ?? [];
    },
    row: () => prisma.orm.public.PostMedia.where({ id: mediaId }).first(),
  };
}

afterAll(async () => {
  redis.disconnect();
  await closeQueueConnections();
  await closePrisma();
});

test("a missing media row is ignored", async () => {
  expect(
    await processMediaScan({ mediaId: crypto.randomUUID() })
  ).toMatchObject({ outcome: "skipped" });
});

test.each(["READY", "REJECTED", "DELETED"] as const)(
  "does not claim terminal media in %s",
  async (status) => {
    const fixture = await createUpload({ status });
    expect(await processMediaScan(fixture.job)).toMatchObject({
      outcome: "skipped",
    });
    expect(await fixture.row()).toMatchObject({ attempts: 0, status });
    expect(await fixture.processJob()).toBeUndefined();
  }
);

test("a duplicate delivery cannot steal a live publication before the key is set", async () => {
  const fixture = await createUpload({ status: "PROCESSING" });
  expect(await processMediaScan(fixture.job)).toMatchObject({
    outcome: "skipped",
  });
  expect(await fixture.row()).toMatchObject({
    attempts: 0,
    status: "PROCESSING",
    publishedKey: null,
  });
  expect(await fixture.publishedObjects()).toEqual([]);
  expect(await fixture.processJob()).toBeUndefined();
});

test("a stalled job can resume an interrupted publication", async () => {
  const fixture = await createUpload({ status: "PROCESSING" });
  expect(await processMediaScan(fixture.job, 1)).toMatchObject({
    outcome: "published",
  });
  expect(await fixture.row()).toMatchObject({ attempts: 1, status: "READY" });
  expect(await fixture.publishedObjects()).toHaveLength(1);
  expect(await fixture.processJob()).toMatchObject({ data: fixture.job });
});

test("a live PROCESSING claim with a published key is left alone", async () => {
  const publishedKey = "media/another-worker/original.png";
  const fixture = await createUpload({ publishedKey, status: "PROCESSING" });
  expect(await processMediaScan(fixture.job, 1)).toMatchObject({
    outcome: "skipped",
  });
  expect(await processMediaScan(fixture.job)).toMatchObject({
    outcome: "skipped",
  });
  expect(await fixture.row()).toMatchObject({
    attempts: 0,
    publishedKey,
    status: "PROCESSING",
  });
  expect(await fixture.publishedObjects()).toEqual([]);
});

test("concurrent scans claim the real database row only once", async () => {
  const fixture = await createUpload();
  const outcomes = await Promise.all([
    processMediaScan(fixture.job),
    processMediaScan(fixture.job),
  ]);
  expect(outcomes.map(({ outcome }) => outcome).toSorted()).toEqual([
    "published",
    "skipped",
  ]);
  expect(await fixture.row()).toMatchObject({ attempts: 1, status: "READY" });
  expect(await fixture.publishedObjects()).toHaveLength(1);
  expect(await fixture.processJob()).toMatchObject({ data: fixture.job });
});

test.each([
  ["CORRUPT", { size: png.length + 999 }],
  ["UNSUPPORTED_TYPE", { bytes: Buffer.from("unrecognized file") }],
  ["MIME_MISMATCH", { mimeType: "video/mp4" }],
  [
    "MALWARE",
    {
      bytes: Buffer.concat([png, Buffer.from("asm-clamav-integration-marker")]),
    },
  ],
] as const)(
  "rejects %s and removes the private object without scheduling derivatives",
  async (reason, options) => {
    const fixture = await createUpload(options);
    expect(await processMediaScan(fixture.job)).toMatchObject({
      outcome: "rejected",
    });
    const row = await fixture.row();
    expect(row).toMatchObject({ rejectedReason: reason, status: "REJECTED" });
    if (reason === "MALWARE") {
      expect(row?.failureDetail).toMatchObject({
        detail: expect.stringContaining("AsmIntegrationFixture"),
      });
    }
    expect(await objectExists(fixture.originalKey)).toBe(false);
    expect(await fixture.publishedObjects()).toEqual([]);
    expect(await fixture.processJob()).toBeUndefined();
  }
);

async function expectRetryable(
  fixture: Awaited<ReturnType<typeof createUpload>>
) {
  expect(await fixture.row()).toMatchObject({
    failureCode: "scan-failed",
    publishedKey: null,
    status: "QUARANTINED",
  });
  expect(await fixture.publishedObjects()).toEqual([]);
  expect(await fixture.processJob()).toBeUndefined();
}

test("a missing S3 object releases the claim and can be retried after upload", async () => {
  const fixture = await createUpload({ omitObject: true });
  await expect(processMediaScan(fixture.job)).rejects.toThrow();
  await expectRetryable(fixture);
  await getS3().write(fixture.originalKey, png);
  expect(await processMediaScan(fixture.job)).toMatchObject({
    outcome: "published",
  });
});

test("an unreachable scanner leaves the upload private until a later scan succeeds", async () => {
  const fixture = await createUpload();
  const restore = overrideScanner({ CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: 1 });
  try {
    await expect(processMediaScan(fixture.job)).rejects.toBeInstanceOf(
      ClamAvUnavailableError
    );
    await expectRetryable(fixture);
  } finally {
    restore();
  }
  expect(await processMediaScan(fixture.job)).toMatchObject({
    outcome: "published",
  });
  expect(await fixture.row()).toMatchObject({
    failureCode: null,
    failureDetail: null,
    status: "READY",
    techMetadata: { avScanned: true },
  });
});

test("developer mode can publish verified data without a configured scanner", async () => {
  const fixture = await createUpload();
  const restore = overrideScanner({
    CLAMAV_HOST: undefined,
    REQUIRE_CLAMAV: false,
  });
  try {
    expect(await processMediaScan(fixture.job)).toMatchObject({
      outcome: "published",
    });
    expect(await fixture.row()).toMatchObject({
      status: "READY",
      techMetadata: { avScanned: false },
    });
  } finally {
    restore();
  }
});

test("publishes scanned bytes with a content hash and uploader snapshot, retains quarantine, and queues derivatives", async () => {
  const fixture = await createUpload();
  expect(await processMediaScan(fixture.job)).toMatchObject({
    outcome: "published",
  });
  const row = await fixture.row();
  if (!row?.publishedKey) {
    throw new Error("Missing published object key");
  }
  const contents = await getS3().file(row.publishedKey).arrayBuffer();
  const metadata = await sharp(Buffer.from(contents)).metadata();
  expect(readMediaIdentityXmp(metadata.xmp?.toString())).toBe(
    fixture.job.mediaId
  );
  const hash = new Bun.CryptoHasher("sha256").update(contents).digest("hex");
  expect(row).toMatchObject({
    detectedMime: "image/png",
    key: row.publishedKey,
    sha256: hash,
    status: "READY",
    techMetadata: { avScanned: true },
    uploaderDisplayName: "Scan fixture uploader",
    uploaderUsername: username,
  });
  expect(row.publishedKey).toBe(
    `media/${fixture.job.mediaId}/original-${hash.slice(0, 16)}.png`
  );
  expect(row.url).toContain(`/${workerEnv.ASMOB_BUCKET}/${row.publishedKey}`);
  expect(await getS3().file(fixture.originalKey).arrayBuffer()).toEqual(
    Uint8Array.from(png).buffer
  );
  expect(await fixture.processJob()).toMatchObject({ data: fixture.job });
});

test("a valid MP4 is remuxed without its private tags and does not receive an image watermark", async () => {
  const privateTag = "ASM_PRIVATE_TEST_TITLE";
  const encoded =
    await Bun.$`ffmpeg -hide_banner -loglevel error -f lavfi -i color=size=32x32:duration=0.2 -c:v libx264 -pix_fmt yuv420p -metadata title=${privateTag} -movflags frag_keyframe+empty_moov -f mp4 pipe:1`.quiet();
  expect(encoded.stdout.includes(privateTag)).toBe(true);
  const fixture = await createUpload({
    bytes: encoded.stdout,
    mimeType: "video/mp4",
  });
  expect(await processMediaScan(fixture.job)).toMatchObject({
    outcome: "published",
  });
  const row = await fixture.row();
  expect(row).toMatchObject({
    detectedMime: "video/mp4",
    exifStripped: true,
    status: "READY",
  });
  if (!row?.publishedKey) {
    throw new Error("Missing published video key");
  }
  const published = Buffer.from(
    await getS3().file(row.publishedKey).arrayBuffer()
  );
  expect(published.includes(privateTag)).toBe(false);
  expect(published.includes(fixture.job.mediaId)).toBe(false);
});

test("an invalid MP4 container fails remuxing and stays private", async () => {
  const bytes = Buffer.from(
    "000000186674797069736f6d0000020069736f6d69736f32",
    "hex"
  );
  const fixture = await createUpload({ bytes, mimeType: "video/mp4" });
  await expect(processMediaScan(fixture.job)).rejects.toThrow();
  await expectRetryable(fixture);
});
