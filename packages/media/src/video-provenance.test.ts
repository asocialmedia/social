import { expect, test } from "bun:test";

import { inspectVideoContainer } from "./video-provenance";

function box(type: string, body = "") {
  const data = Buffer.alloc(8 + Buffer.byteLength(body));
  data.writeUInt32BE(data.length);
  data.write(type, 4);
  data.write(body, 8);
  return data;
}
const prefix = box("ftyp", "isom");
const movie = box("moov", "plain");
const media = box("mdat", "ordinary video bytes");
function allowed(...boxes: Buffer[]) {
  const data = Buffer.concat(boxes);
  return inspectVideoContainer(data.length, (offset, length) =>
    Promise.resolve(data.subarray(offset, offset + length))
  );
}

test("unmarked MP4 can be transcoded in either layout", async () => {
  expect(await allowed(prefix, movie, media)).toBe(true);
  expect(await allowed(prefix, media, movie)).toBe(true);
});
test("preserve metadata before or after the payload", async () => {
  for (const marker of [
    "uuid",
    "jumb",
    "XMP_",
    "asocialmedia.cc",
    "<x:xmpmeta>",
    "DigitalSourceType",
    "c2pa",
  ]) {
    expect(await allowed(prefix, box("moov", marker), media)).toBe(false);
    expect(await allowed(prefix, media, movie, box("uuid", marker))).toBe(
      false
    );
  }
});
test("fall back on unsupported, incomplete and over-budget containers", async () => {
  expect(await allowed(box("RIFF"), movie, media)).toBe(false);
  expect(await allowed(prefix, movie, media.subarray(0, 12))).toBe(false);
  expect(await allowed(prefix, movie, media, Buffer.alloc(3))).toBe(false);
  expect(
    await allowed(prefix, movie, media, box("free", " ".repeat(4 * 1024 ** 2)))
  ).toBe(false);
  expect(
    await inspectVideoContainer(1024, () => Promise.resolve(new Uint8Array(0)))
  ).toBe(false);
});
test("seek over an extended 1 GiB media box to find a trailing manifest", async () => {
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1);
  header.write("mdat", 4);
  header.writeUInt32BE(1024 ** 3, 12);
  const start = Buffer.concat([prefix, movie, header]);
  const end = box("uuid", "c2pa manifest");
  const tail = prefix.length + movie.length + 1024 ** 3;
  let total = 0;
  const result = await inspectVideoContainer(
    tail + end.length,
    (offset, length) => {
      total += length;
      return Promise.resolve(
        offset === tail
          ? end.subarray(0, length)
          : start.subarray(offset, offset + length)
      );
    }
  );
  expect(result).toBe(false);
  expect(total).toBeLessThan(100);
});
