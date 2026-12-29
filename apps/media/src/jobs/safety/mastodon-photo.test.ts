import { expect, mock, test } from "bun:test";

import sharp from "sharp";

import { encodeReviewedPhoto } from "./mastodon-clip";

const photo = await sharp({
  create: { width: 24, height: 12, channels: 3, background: "teal" },
})
  .png()
  .toBuffer();

test("one stalled decode keeps the same quality and still enforces the proxy limit", async () => {
  const encode = mock((_size: number, _quality: number, _seconds: number) =>
    Promise.resolve(Buffer.alloc(10))
  );
  encode.mockRejectedValueOnce(
    new Error("timeout: 93% complete\nVipsImage: killed")
  );
  encode.mockResolvedValueOnce(Buffer.alloc(196_609));
  expect(await encodeReviewedPhoto(photo, encode)).toHaveLength(10);
  expect(encode.mock.calls).toEqual([
    [1200, 82, 3],
    [1200, 82, 6],
    [640, 68, 3],
  ]);
});

test("decode errors and oversized results never bypass assessment", async () => {
  const fail = mock(() => Promise.reject(new Error("invalid raster")));
  await expect(encodeReviewedPhoto(photo, fail)).rejects.toThrow(
    "invalid raster"
  );
  expect(fail).toHaveBeenCalledTimes(1);
  await expect(
    encodeReviewedPhoto(photo, () => Promise.resolve(Buffer.alloc(196_609)))
  ).rejects.toThrow("Oversized");
  const bytes = await encodeReviewedPhoto(photo);
  expect(await sharp(bytes).metadata()).toMatchObject({
    width: 24,
    height: 12,
    format: "jpeg",
  });
});
