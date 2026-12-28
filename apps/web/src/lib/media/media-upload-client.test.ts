import { expect, test } from "bun:test";

import { uploadMediaFile, watchMediaStatus } from "./media-upload-client";
import { MULTIPART_UPLOAD_PART_SIZE_BYTES } from "./multipart-upload";

test("1 GiB uploads use the initial signatures and retry lost assembly without resending bytes", async () => {
  const previousFetch = globalThis.fetch;
  const previousXhr = Object.getOwnPropertyDescriptor(
    globalThis,
    "XMLHttpRequest"
  );
  const requests: string[] = [];
  const received: number[] = [];
  let completions = 0;
  const partSize = MULTIPART_UPLOAD_PART_SIZE_BYTES;
  const partUrls = Array.from({ length: 64 }, (_, i) => String(i + 1));
  class StorageRequest extends EventTarget {
    readonly upload = new EventTarget();
    status = 200;
    part = 0;
    open(method: string, url: string) {
      expect(method).toBe("PUT");
      this.part = Number(url);
    }
    send(blob: Blob) {
      expect(blob.size).toBe(partSize);
      received.push(this.part);
      queueMicrotask(() => this.dispatchEvent(new Event("load")));
    }
    getResponseHeader(name: string) {
      expect(name).toBe("ETag");
      return String(this.part);
    }
  }
  try {
    Object.defineProperty(globalThis, "XMLHttpRequest", {
      configurable: true,
      value: StorageRequest,
    });
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value: (url: string, init: RequestInit) => {
        requests.push(url);
        if (url.endsWith("/initiate")) {
          return Promise.resolve(
            Response.json({
              mediaId: "test",
              multipartUpload: { partSize, partUrls, uploadId: "session" },
              status: "UPLOADING",
            })
          );
        }
        if (url.endsWith("/complete")) {
          const body = JSON.parse(String(init.body));
          expect(body.parts).toEqual(
            partUrls.map((eTag, index) => ({ eTag, partNumber: index + 1 }))
          );
          completions += 1;
          if (completions === 1) {
            return Promise.reject(new TypeError("response lost"));
          }
        }
        return Promise.resolve(Response.json({ status: "QUARANTINED" }));
      },
    });
    const file = new File([], "video.mp4", { type: "video/mp4" });
    Object.defineProperties(file, {
      size: { value: 1024 ** 3 },
      slice: { value: (start: number, end: number) => ({ size: end - start }) },
    });
    expect(
      await uploadMediaFile(file, {
        standardVideo: true,
        waitForProcessing: false,
      })
    ).toEqual({
      mediaId: "test",
      status: "QUEUED",
    });
    expect(received).toEqual(partUrls.map(Number));
    expect(requests).toEqual([
      "/api/upload/initiate",
      "/api/upload/complete",
      "/api/upload/complete",
      "/api/upload/finalize",
    ]);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousXhr) {
      Object.defineProperty(globalThis, "XMLHttpRequest", previousXhr);
    } else {
      Reflect.deleteProperty(globalThis, "XMLHttpRequest");
    }
  }
});

test("comment upload initiation sends the viewer who selected the attachment", async () => {
  const previousFetch = globalThis.fetch;
  const requests: unknown[] = [];
  try {
    Object.assign(globalThis, {
      fetch: (url: string, init: RequestInit) => {
        requests.push({ url, body: JSON.parse(String(init.body)) });
        return Promise.resolve(
          Response.json({
            mediaId: "existing",
            status: "READY",
            uploadUrl: null,
          })
        );
      },
    });
    await uploadMediaFile(
      new File(["gif"], "preview.gif", { type: "image/gif" }),
      {
        expectedViewerId: "original",
        purpose: "comment",
      }
    );
    expect(requests).toMatchObject([
      {
        url: "/api/upload/initiate",
        body: { expectedViewerId: "original", purpose: "comment" },
      },
    ]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("published images can report READY on the first early status check", async () => {
  const previousFetch = globalThis.fetch;
  const requests: string[] = [];
  try {
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value: (url: string) => {
        requests.push(url);
        return Promise.resolve(Response.json({ status: "READY" }));
      },
    });
    expect(await watchMediaStatus("photo", { background: true })).toEqual({
      status: "READY",
    });
    expect(requests).toEqual(["/api/media/photo/status"]);
  } finally {
    globalThis.fetch = previousFetch;
  }
}, 3000);
