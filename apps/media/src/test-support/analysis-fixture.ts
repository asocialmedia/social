import { prisma, redis } from "@asm/db";
import type { Models } from "@asm/db";

import { getS3 } from "../storage/s3";

type MediaFixture = Parameters<typeof prisma.orm.public.PostMedia.create>[0];
type AnalysisMetadata = NonNullable<Models.public_PostMedia["techMetadata"]>;

export async function createAnalysisFixture(
  type: "AUDIO" | "IMAGE" | "VIDEO",
  overrides: Partial<MediaFixture> = {}
) {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Run analysis tests with bun run test --integration.");
  }
  const id = crypto.randomUUID();
  const key = `test-analysis/${id}/published`;
  const mime = { AUDIO: "audio/mpeg", IMAGE: "image/png", VIDEO: "video/mp4" };
  const objects = new Set<string>();
  await prisma.orm.public.PostMedia.create({
    _type: type,
    id,
    key,
    mimeType: mime[type],
    publishedKey: key,
    status: "READY",
    url: "",
    ...overrides,
  });
  return {
    async clean() {
      await prisma.orm.public.PostMedia.where({ id }).deleteAndCount();
      await Promise.all([...objects].map((object) => getS3().delete(object)));
      redis.disconnect();
    },
    id,
    key,
    async put(bytes: Uint8Array | string | Blob, object = key) {
      await getS3().write(object, bytes);
      objects.add(object);
    },
    async read() {
      const row = await prisma.orm.public.PostMedia.first({ id });
      if (!row) {
        throw new Error("Missing analysis fixture");
      }
      const metadata = jsonObject(row.techMetadata);
      return { ...row, metadata, stages: jsonObject(metadata.analysisStages) };
    },
  };
}

function jsonObject(value: AnalysisMetadata | null | undefined) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Extract<AnalysisMetadata, Readonly<Record<string, unknown>>>)
    : {};
}
