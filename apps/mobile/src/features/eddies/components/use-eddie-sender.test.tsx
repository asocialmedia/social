import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { ZEPH_STICKERS } from "@asm/media";
import type { ZephSticker } from "@asm/media";
import { usePendingEddies } from "@asm/ui/lib/eddie-outbox";
import { useEddieSession, eddieSessionSignal } from "@asm/ui/lib/eddie-session";
import { Window } from "happy-dom";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

const image = {
  uri: "file:///photo.jpg",
  name: "photo.jpg",
  mimeType: "image/jpeg",
  size: 200,
};
const gif = {
  url: "https://example.test/full.gif",
  preview: "https://example.test/preview.gif",
  slug: "cat",
  id: "cat",
  title: "cat",
};
const publish = mock(() =>
  Promise.resolve({ id: "created", createdAt: new Date().toISOString() })
);
const upload = mock(() => Promise.resolve({ mediaId: "m", status: "READY" }));
const download = mock(() =>
  Promise.resolve({ ...image, mimeType: "image/gif" })
);
const pick = mock(() => Promise.resolve([image]));
mock.module("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
const count = mock(() => {});
let viewer = "viewer";
mock.module("@/features/media-upload/lib/upload-client", () => ({
  uploadMedia: upload,
  watchMediaStatus: mock(() => Promise.resolve("READY")),
  finishFromFinalize: mock(() => {}),
  UploadError: class extends Error {},
}));
mock.module("@/features/media-upload/lib/upload-api", () => ({
  discardDraftMedia: mock(() => {}),
  saveAltText: mock(() => {}),
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: viewer } }),
}));
mock.module("@/features/composer/lib/publish-api", () => ({
  createEddie: publish,
}));
mock.module("@/features/composer/lib/pick-media", () => ({
  pickPhotosAndVideos: pick,
  downloadGif: download,
  zephAsset: (sticker: ZephSticker) => ({
    sticker,
    preview: sticker.path,
    url: sticker.path,
  }),
  downloadSticker: () =>
    Promise.resolve({
      ...image,
      uri: "file:///01-wave.webp",
      name: "01-wave.webp",
      mimeType: "image/webp",
    }),
}));
mock.module("@/features/post/lib/comment-count-deltas", () => ({
  applyCountDelta: count,
}));
mock.module("@/components/feedback/toast", () => ({ toast: mock(() => {}) }));
mock.module("@/lib/lifecycle/telemetry", () => ({ logWarn: mock(() => {}) }));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.test",
}));
mock.module("@/lib/interaction/haptics", () => ({ haptic: mock(() => {}) }));
const { useEddieSender } = await import("./use-eddie-sender");
const dom = new Window();
const initial = { document: globalThis.document, window: globalThis.window };
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
});
let root: Root;
let sender: ReturnType<typeof useEddieSender>;
function Probe({ postId }: { postId: string }) {
  useEddieSession(viewer);
  const current = useEddieSender(postId, "reply");
  useLayoutEffect(() => {
    sender = current;
  }, [current]);
  const pending = usePendingEddies(viewer, postId, []);
  return <span>{pending.map(([, item]) => item.preview).join(",")}</span>;
}
async function render(postId: string) {
  await act(() => root.render(<Probe postId={postId} />));
}
beforeEach(() => {
  root = createRoot(dom.document.body as unknown as HTMLElement);
  viewer = "viewer";
  publish.mockClear();
  upload.mockClear();
  count.mockClear();
});
afterEach(async () => {
  await act(() => root.unmount());
});
afterAll(async () => {
  await dom.happyDOM.close();
  Object.assign(globalThis, initial, { IS_REACT_ACT_ENVIRONMENT: false });
});

test("native image send previews immediately, waits for exact upload, and rolls back with both attachment and text", async () => {
  const pending = Promise.withResolvers<{ mediaId: string; status: string }>();
  upload.mockImplementationOnce(() => pending.promise);
  publish.mockImplementationOnce(() => Promise.reject(new Error("offline")));
  await render("post");
  await act(async () => {
    sender.setText("A photo");
    await sender.pickImage();
  });
  expect(sender.canSubmit).toBe(true);
  let first: ReturnType<typeof sender.send> | undefined;
  await act(async () => {
    first = sender.send();
    expect(await sender.send()).toBeNull();
  });
  expect(dom.document.body.textContent).toBe(image.uri);
  expect(sender.text).toBe("");
  expect(publish).not.toHaveBeenCalled();
  await act(async () => {
    pending.resolve({ mediaId: "m", status: "READY" });
    expect(await first).toBeNull();
  });
  expect(dom.document.body.textContent).toBe("");
  expect(sender.text).toBe("A photo");
  expect(sender.attachments[0].uri).toBe(image.uri);
  expect(count).not.toHaveBeenCalled();
  viewer = "different";
  await render("post");
  expect(sender.text).toBe("");
  expect(sender.attachments).toHaveLength(0);
  viewer = "viewer";
  await render("post");
  await act(async () => {
    await sender.send();
  });
  expect(publish).toHaveBeenCalledTimes(2);
  expect(upload).toHaveBeenCalledWith(
    expect.objectContaining({ uri: image.uri }),
    expect.objectContaining({ expectedViewerId: "viewer" })
  );
  expect(publish).toHaveBeenCalledWith(
    "post",
    {
      expectedViewerId: "viewer",
      submissionId: expect.any(String),
      content: "A photo",
      mediaIds: ["m"],
      parentId: "reply",
    },
    expect.any(AbortSignal)
  );
  expect(upload).toHaveBeenCalledTimes(1);
  expect(count).toHaveBeenCalledTimes(1);
  expect(sender.attachments).toHaveLength(0);
  expect(sender.text).toBe("");
});

test("GIF send while downloading survives composer unmount and uses finalized id", async () => {
  const deferred = Promise.withResolvers<typeof image>();
  download.mockImplementationOnce(() => deferred.promise);
  await render("gif");
  await act(() => sender.pickGif(gif));
  expect(sender.canSubmit).toBe(true);
  let result: ReturnType<typeof sender.send> | undefined;
  await act(() => {
    result = sender.send();
  });
  expect(dom.document.body.textContent).toBe(gif.preview);
  expect(upload).not.toHaveBeenCalled();
  await act(() => root.render(null));
  await act(async () => {
    deferred.resolve({ ...image, mimeType: "image/gif" });
    await result;
  });
  expect(publish).toHaveBeenCalledWith(
    "gif",
    {
      expectedViewerId: "viewer",
      submissionId: expect.any(String),
      content: "",
      mediaIds: ["m"],
      parentId: "reply",
    },
    expect.any(AbortSignal)
  );
  await render("gif");
  expect(sender.attachments).toHaveLength(0);
  expect(sender.canSubmit).toBe(false);
});

test("account changes while the photo picker is open discard its late result", async () => {
  const pending = Promise.withResolvers<(typeof image)[]>();
  pick.mockImplementationOnce(() => pending.promise);
  await render("picker");
  const picking = sender.pickImage();
  viewer = "different";
  await render("picker");
  await act(async () => {
    pending.resolve([image]);
    await picking;
  });
  expect(upload).not.toHaveBeenCalled();
  expect(sender.attachments).toHaveLength(0);
});

test("account changes during an unmounted GIF send keep only a retryable original draft", async () => {
  const pending = Promise.withResolvers<typeof image>();
  download.mockImplementationOnce(() => pending.promise);
  await render("gif-switch");
  await act(() => sender.pickGif(gif));
  let queued: ReturnType<typeof sender.send> | undefined;
  await act(() => {
    queued = sender.send();
  });
  await act(() => root.render(null));
  viewer = "different";
  await render("gif-switch");
  expect(await queued).toBeNull();
  expect(sender.attachments).toHaveLength(0);
  viewer = "viewer";
  await render("gif-switch");
  await act(async () => {
    pending.resolve({ ...image, mimeType: "image/gif" });
    await pending.promise;
  });
  expect(sender.attachments[0]?.status).toBe("error");
  expect(upload).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  await act(() => sender.retryAttachment(sender.attachments[0].localId));
  await act(async () => {
    await sender.send();
  });
  expect(publish).toHaveBeenCalledTimes(1);
});

test("a suspended native upload cannot publish after the viewer changes", async () => {
  const pending = Promise.withResolvers<{ mediaId: string; status: string }>();
  upload.mockImplementationOnce(() => pending.promise);
  await render("upload-switch");
  await act(async () => {
    sender.setText("Keep");
    await sender.pickImage();
  });
  let queued: ReturnType<typeof sender.send> | undefined;
  await act(() => {
    queued = sender.send();
  });
  viewer = "different";
  await render("upload-switch");
  expect(await queued).toBeNull();
  await act(async () => {
    pending.resolve({ mediaId: "old", status: "READY" });
    await pending.promise;
  });
  expect(publish).not.toHaveBeenCalled();
  expect(sender.attachments).toHaveLength(0);
  expect(sender.text).toBe("");
  viewer = "viewer";
  await render("upload-switch");
  expect(sender.text).toBe("Keep");
  expect(sender.sending).toBe(false);
});

test("failed upload never posts an unintended text-only reply", async () => {
  const pending = Promise.withResolvers<{ mediaId: string; status: string }>();
  upload.mockImplementationOnce(() => pending.promise);
  await render("failed");
  await act(async () => {
    sender.setText("Keep me");
    await sender.pickImage();
  });
  await act(async () => {
    const job = sender.send();
    pending.reject(new Error("network"));
    expect(await job).toBeNull();
  });
  expect(publish).not.toHaveBeenCalled();
  expect(sender.attachments[0].status).toBe("error");
  expect(sender.text).toBe("Keep me");
  expect(sender.sending).toBe(false);
});

test("a new viewer can send a text Eddie immediately and only the old session is cancelled", async () => {
  await render("native-post");
  const previous = eddieSessionSignal(viewer);
  expect(previous.aborted).toBe(false);
  viewer = "next-reader";
  await render("community-post");
  expect(previous.aborted).toBe(true);
  const current = eddieSessionSignal(viewer);
  expect(current.aborted).toBe(false);
  await act(() => sender.setText("Hello"));
  await act(async () => {
    expect(await sender.send()).not.toBeNull();
  });
  expect(publish).toHaveBeenCalledWith(
    "community-post",
    expect.objectContaining({
      content: "Hello",
      expectedViewerId: viewer,
      mediaIds: [],
    }),
    current
  );
  expect(sender.text).toBe("");
});

test("native sticker-only Eddie waits for a WebP upload and publishes once", async () => {
  await render("zeph");
  await act(() => sender.pickSticker(ZEPH_STICKERS[0]));
  await act(async () => {
    await sender.send();
  });
  expect(upload).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(sender.attachments).toHaveLength(0);
});
