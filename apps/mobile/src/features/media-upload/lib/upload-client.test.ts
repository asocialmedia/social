import { afterAll, expect, mock, test } from "bun:test";

import { HttpError } from "./retry";

const partSize = 16 * 1024 ** 2;
const partUrls = Array.from({ length: 64 }, (_value, index) => String(index));
const source = {
  name: "clip.mp4",
  uri: "file:///clip.mp4",
  mimeType: "video/mp4",
  size: 1024 ** 3,
};
const completeMultipart = mock((_request: unknown, _signal: unknown) =>
  Promise.resolve()
);
const finalizeUpload = mock(() => Promise.resolve({ status: "QUARANTINED" }));
const presignPart = mock(() =>
  Promise.reject(new Error("unexpected signing call"))
);
const transferred: number[] = [];
let fail = false;
let siblingAborted = false;
mock.module("@/lib/lifecycle/telemetry", () => ({
  logInfo: () => {},
  logError: () => {},
  logWarn: () => {},
}));
mock.module("./upload-api", () => ({
  completeMultipart,
  finalizeUpload,
  presignPart,
  fetchMediaStatus: () => Promise.resolve({ status: "FAILED" }),
  initiateUpload: () =>
    Promise.resolve({
      mediaId: "local",
      multipartUpload: { partSize, partUrls, uploadId: "multi" },
    }),
}));
mock.module("./upload-transport", () => ({
  putWholeFile: () => Promise.reject(new Error("unexpected single PUT")),
  putFilePart: async ({
    url,
    signal,
    start,
    end,
  }: {
    url: string;
    signal: AbortSignal;
    start: number;
    end: number;
  }) => {
    if (fail) {
      if (url === "0") {
        throw new HttpError("forbidden", 403);
      }
      signal.addEventListener("abort", () => {
        siblingAborted = true;
      });
      await Bun.sleep(10);
    }
    expect(start).toBe(Number(url) * partSize);
    expect(end).toBe(start + partSize);
    transferred.push(Number(url));
    return `tag${url}`;
  },
}));
const { uploadMedia, watchMediaStatus } = await import("./upload-client");
afterAll(() => mock.restore());

test("native 1 GiB transfer uses every initial signature and returns after quarantine", async () => {
  const outcome = await uploadMedia(source, {
    purpose: "post",
    waitForProcessing: false,
  });
  expect(outcome.status).toBe("QUARANTINED");
  expect(transferred).toEqual(partUrls.map(Number));
  expect(presignPart).not.toHaveBeenCalled();
  expect(completeMultipart).toHaveBeenCalledWith(
    {
      mediaId: "local",
      uploadId: "multi",
      parts: partUrls.map((url, index) => ({
        partNumber: index + 1,
        eTag: `tag${url}`,
      })),
    },
    undefined
  );
});

test("permanent part failure cancels the sibling and skips assembly", async () => {
  fail = true;
  completeMultipart.mockClear();
  finalizeUpload.mockClear();
  await expect(
    uploadMedia(source, { purpose: "post", waitForProcessing: false })
  ).rejects.toMatchObject({ step: "upload" });
  expect(siblingAborted).toBe(true);
  expect(completeMultipart).not.toHaveBeenCalled();
  expect(finalizeUpload).not.toHaveBeenCalled();
  await Bun.sleep(15);
});

test("an author can distinguish terminal processing failures from a disconnected watcher", async () => {
  await expect(watchMediaStatus("local")).rejects.toMatchObject({
    terminalFailure: true,
  });
});
