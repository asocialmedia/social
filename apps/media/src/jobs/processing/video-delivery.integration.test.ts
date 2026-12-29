import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { closePrisma, prisma } from "@asm/db";

import { resolveWorkerMediaLimits } from "../../runtime/env";
import { getS3 } from "../../storage/s3";
import { processMediaVideo } from "./process-video";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run video delivery tests with bun run test --integration.");
}

afterAll(closePrisma);

test("a new upload publishes a complete playable rendition before progressive MP4, then expands the master", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "asm-video-"));
  const sourcePath = path.join(dir, "clip");
  const mediaId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const uploadedKeys: string[] = [];
  const s3 = getS3();
  await prisma.orm.public.Users.create({
    displayName: "Video delivery",
    email: `${userId}@example.test`,
    id: userId,
    username: userId.slice(0, 24),
  });
  try {
    await Bun.$`ffmpeg -loglevel error -f lavfi -i testsrc2=size=854x480:rate=12 -t 16 -c:v libx264 -preset ultrafast -f mp4 ${sourcePath}`.quiet();
    await prisma.orm.public.PostMedia.create({
      _type: "VIDEO",
      id: mediaId,
      key: mediaId,
      mimeType: "video/mp4",
      size: Bun.file(sourcePath).size,
      status: "READY",
      url: "",
      userId,
    });
    await processMediaVideo({
      sourcePath,
      mediaId,
      limits: resolveWorkerMediaLimits(),
      storageId: `${mediaId}/${crypto.randomUUID()}`,
      uploadedKeys,
    });
    const media = await prisma.orm.public.PostMedia.select("hasHls")
      .where({ id: mediaId })
      .first();
    expect(media?.hasHls).toBe(true);
    const rows = await prisma.orm.public.PostMediaDerivatives.select(
      "kind",
      "key"
    )
      .where({ mediaId })
      .all();
    const master = rows.find((row) => row.kind === "hls")?.key;
    const progressive = rows.find((row) => row.kind === "mp4")?.key;
    if (!master || !progressive) {
      throw new Error("Missing playback derivative");
    }
    expect(uploadedKeys.indexOf(master)).toBeGreaterThan(0);
    expect(uploadedKeys.indexOf(master)).toBeLessThan(
      uploadedKeys.indexOf(progressive)
    );
    const playlist = await s3.file(master).text();
    expect(playlist).toContain("360p.m3u8");
    expect(playlist).toContain("480p.m3u8");
    for (const level of ["360p", "480p"]) {
      const key = master.replace("master.m3u8", `${level}.m3u8`);
      const child = await s3.file(key).text();
      expect(child).toContain("#EXT-X-ENDLIST");
      for (const file of child
        .split("\n")
        .filter((line) => line.endsWith(".m4s"))) {
        expect(uploadedKeys).toContain(master.replace("master.m3u8", file));
      }
    }
  } finally {
    await Promise.all(uploadedKeys.map((key) => s3.delete(key)));
    await prisma.orm.public.PostMediaDerivatives.where({
      mediaId,
    }).deleteAndCount();
    await prisma.orm.public.PostMedia.where({ id: mediaId }).deleteAndCount();
    await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
    await rm(dir, { recursive: true, force: true });
  }
}, 45_000);
