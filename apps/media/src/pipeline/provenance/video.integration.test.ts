import { expect, test } from "bun:test";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import paths from "node:path";

import { mediaIdentityXmp, inspectVideoContainer } from "@asm/media";
import { Reader, Context } from "@contentauth/c2pa-node";

import { inspectAssetProvenance } from "./reader";
import { stampAiGenerated } from "./stamp";
import { stampPlatformProvenance } from "./stamp-platform";

const mime = "video/mp4";
test("video XMP survives extraction as an AI and source hint", async () => {
  const dir = await mkdtemp(paths.join(tmpdir(), "asm-video-xmp-"));
  try {
    const path = paths.join(dir, "original.mp4");
    const xmp = Buffer.from(mediaIdentityXmp("source-media", true));
    await Bun.$`ffmpeg -loglevel error -f lavfi -i color=s=128x128:d=1 -c:v libx264 ${path}`;
    const header = Buffer.alloc(8);
    header.writeUInt32BE(24 + xmp.length);
    header.write("uuid", 4);
    const adobeXmp = Buffer.from("be7acfcb97a942e89c71999491e3afac", "hex");
    await appendFile(path, Buffer.concat([header, adobeXmp, xmp]));
    expect(await inspectAssetProvenance(path, mime)).toMatchObject({
      sourceMediaId: "source-media",
      signatureTrusted: false,
      verdict: { aiGenerated: true },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test.skipIf(process.env.ASM_TEST_LOCAL_SIGNING !== "1")(
  "both signers retain the original active manifest after MP4 remux",
  async () => {
    const dir = await mkdtemp(paths.join(tmpdir(), "asm-video-sign-"));
    try {
      const clean = paths.join(dir, "clean.mp4");
      const signed = paths.join(dir, "source.mp4");
      await Bun.$`ffmpeg -loglevel error -f lavfi -i color=s=128x128:d=1 -c:v libx264 ${clean}`;
      const context = {
        mime,
        mediaId: "fixture",
        uploaderUsername: null,
        uploaderDisplayName: null,
        hashedUploaderId: null,
        detectionReason: "fixture",
      };
      expect(await stampAiGenerated(clean, signed, context)).toBe(true);
      const file = Bun.file(signed);
      expect(
        await inspectVideoContainer(
          file.size,
          async (offset, length) =>
            new Uint8Array(
              await file.slice(offset, offset + length).arrayBuffer()
            )
        )
      ).toBe(false);
      const inspected = await inspectAssetProvenance(signed, mime);
      expect(inspected?.verdict.aiGenerated).toBe(true);
      const original = { mimeType: mime, path: signed };
      const sdk = new Context({
        verify: { verifyAfterReading: true, verifyTrust: false },
      });
      const source = await Reader.fromAsset(original, sdk);
      const parent = source?.json().active_manifest;
      expect(parent).toBeTruthy();
      const remux = paths.join(dir, "remux.mp4");
      await Bun.$`ffmpeg -loglevel error -i ${signed} -map_metadata -1 -c copy ${remux}`;
      await Promise.all(
        [stampAiGenerated, stampPlatformProvenance].map(async (sign, index) => {
          const path = paths.join(dir, `published-${index}.mp4`);
          expect(await sign(remux, path, { ...context, original })).toBe(true);
          const output = await Reader.fromAsset({ mimeType: mime, path }, sdk);
          expect(output?.json().validation_state).toBe("Valid");
          expect(output?.getActive()?.ingredients?.[0]?.active_manifest).toBe(
            parent
          );
          expect(Object.keys(output?.json().manifests ?? {})).toHaveLength(2);
        })
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  30_000
);
