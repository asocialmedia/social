import { beforeEach, expect, mock, test } from "bun:test";

const source = {
  uri: "file:///original.mov",
  name: "original.mov",
  mimeType: "video/quicktime",
  size: 40 * 1024 ** 2,
  durationMs: 12_000,
  width: 3840,
  height: 2160,
};
const temp = "file:///compressed.mp4";
let output = temp;
let signed = false;
const close = mock(() => {});
let size = 4 * 1024 ** 2;
const deleted: string[] = [];
const cancelCompression = mock((_id: string) => {});
mock.module("expo-file-system", () => ({
  File: class {
    readonly uri: string;
    exists = true;
    size = size;
    constructor(uri: string) {
      this.uri = uri;
    }
    open() {
      expect(this.uri).toBe(source.uri);
      const bytes = Buffer.alloc(32);
      bytes.writeUInt32BE(8);
      bytes.write("ftyp", 4);
      bytes.writeUInt32BE(8, 8);
      bytes.write(signed ? "uuid" : "moov", 12);
      bytes.write("mdat", 20);
      return {
        offset: 0,
        close,
        readBytes(length: number) {
          return Promise.resolve(
            bytes.subarray(this.offset, this.offset + length)
          );
        },
      };
    }
    delete() {
      deleted.push(this.uri);
      this.exists = false;
    }
  },
}));
mock.module("react-native-compressor", () => ({
  Video: {
    cancelCompression,
    compress: (
      _uri: string,
      opts: { getCancellationId: (id: string) => void },
      progress: (fraction: number) => void
    ) => {
      opts.getCancellationId("codec");
      progress(0.5);
      return Promise.resolve(output);
    },
  },
  getVideoMetaData: () => Promise.resolve({ width: 1920, height: 1080 }),
}));
const { prepareVideo } = await import("./prepare-video");
beforeEach(() => {
  signed = false;
  close.mockClear();
  deleted.length = 0;
  output = temp;
  size = 4 * 1024 ** 2;
});
test("standard video uses output metadata and releases the temporary copy", async () => {
  const progress = mock((_value: number) => {});
  const result = await prepareVideo(source, undefined, progress);
  expect(result?.source).toMatchObject({
    uri: temp,
    size,
    width: 1920,
    height: 1080,
    mimeType: "video/mp4",
    name: "original.mp4",
  });
  expect(progress).toHaveBeenCalledWith(50);
  expect(deleted).toEqual([]);
  result?.dispose();
  expect(deleted).toEqual([temp]);
});
test("the original is never deleted when a codec declines the encode", async () => {
  output = source.uri;
  expect(await prepareVideo(source, undefined, () => {})).toBeNull();
  expect(deleted).toEqual([]);
});
test("discard a larger encode", async () => {
  size = source.size + 1;
  expect(await prepareVideo(source, undefined, () => {})).toBeNull();
  expect(deleted).toEqual([temp]);
});
test("cancel the active encoder and discard a late result", async () => {
  const controller = new AbortController();
  expect(
    await prepareVideo(source, controller.signal, () => controller.abort())
  ).toBeNull();
  expect(cancelCompression).toHaveBeenCalledWith("codec");
  expect(deleted).toEqual([temp]);
});

test("keep the original and close the native file handle before encoding signed media", async () => {
  signed = true;
  const progress = mock(() => {});
  expect(await prepareVideo(source, undefined, progress)).toBeNull();
  expect(close).toHaveBeenCalledTimes(1);
  expect(progress).not.toHaveBeenCalled();
  expect(deleted).toEqual([]);
});
