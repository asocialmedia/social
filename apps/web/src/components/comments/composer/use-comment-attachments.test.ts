import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import type { PostData } from "@asm/db";
import { ZEPH_STICKERS } from "@asm/media";
import {
  createEddieReceipts,
  firstEddieChange,
  getEddiePreview,
  usePendingEddies,
} from "@asm/ui/lib/eddie-outbox";
import { useEddieSession } from "@asm/ui/lib/eddie-session";
import { Window } from "happy-dom";
import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

const upload = mock(() =>
  Promise.resolve({ mediaId: "media", status: "QUEUED" })
);
const publish = mock(() => Promise.resolve({ id: "created" }));
const toast = mock(() => {});
mock.module("@/lib/media/media-upload-client", () => ({
  uploadMediaFile: upload,
}));
mock.module("@/lib/media/watch-published", () => ({
  watchPublished: mock(() => {}),
}));
mock.module("@/lib/gooey-toast", () => ({ useToast: () => ({ toast }) }));
mock.module("../data/mutations", () => ({
  useSubmitCommentMutation: () => ({ mutateAsync: publish }),
}));

const { useCommentSender } = await import("./use-comment-sender");
const dom = new Window();
const post = { id: "p" } as PostData;
const initial = {
  document: globalThis.document,
  window: globalThis.window,
  sessionStorage: globalThis.sessionStorage,
};
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
  sessionStorage: dom.sessionStorage,
});
let sender: ReturnType<typeof useCommentSender>;
let root: Root;
function Probe({
  viewerId = "v",
  postId = "p",
  parentId,
  receipt = false,
}: {
  viewerId?: string;
  postId?: string;
  parentId?: string;
  receipt?: boolean;
}) {
  useEddieSession(viewerId);
  const state = useCommentSender({
    viewerId,
    postId,
    parentId,
    applyCreated: () => {},
  });
  const pending = usePendingEddies(
    viewerId,
    postId,
    receipt
      ? [
          {
            id: "created",
            postId,
            parentId,
            user: { id: viewerId },
            attachments: [{ id: "media" }],
          },
        ]
      : []
  );
  useLayoutEffect(() => {
    sender = state;
  }, [state]);
  return createElement(
    "div",
    null,
    pending.map(([, item]) => item.preview).join(",")
  );
}
async function render(props: Parameters<typeof Probe>[0] = {}) {
  await act(() => root.render(createElement(Probe, props)));
}
beforeEach(() => {
  upload.mockClear();
  publish.mockClear();
  toast.mockClear();
  root = createRoot(dom.document.body as unknown as HTMLElement);
});
afterEach(async () => {
  await act(() => root.unmount());
});
afterAll(async () => {
  await dom.happyDOM.close();
  Object.assign(globalThis, initial, { IS_REACT_ACT_ENVIRONMENT: false });
});

const image = new File(["image"], "photo.png", { type: "image/png" });

test("one local preview immediately, one mutation even across double tap and early stream echo", async () => {
  const pending = Promise.withResolvers<{ mediaId: string; status: string }>();
  const receipt = Promise.withResolvers<{ id: string }>();
  upload.mockImplementationOnce(() => pending.promise);
  publish.mockImplementationOnce(() => receipt.promise);
  await render();
  await act(() => {
    sender.setInput("Caption");
    void sender.startUpload([image]);
  });
  expect(sender.isUploading).toBe(true);
  expect(upload).toHaveBeenCalledWith(image, {
    expectedViewerId: "v",
    signal: expect.any(AbortSignal),
    purpose: "comment",
    waitForProcessing: false,
  });
  const preview = sender.attachments[0].objectUrl;
  let first: ReturnType<typeof sender.send> | undefined;
  await act(async () => {
    first = sender.send(post);
    expect(await sender.send(post)).toBeNull();
  });
  expect(dom.document.body.textContent).toBe(preview);
  expect(publish).not.toHaveBeenCalled();
  await render({ postId: "elsewhere" });
  expect(dom.document.body.textContent).toBe("");
  expect(sender.attachments).toHaveLength(0);
  expect(sender.input).toBe("");
  await render();
  expect(sender.pending).toBe(true);
  await act(async () => {
    pending.resolve({ mediaId: "media", status: "QUEUED" });
    await Promise.resolve();
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledWith({
    content: "Caption",
    expectedViewerId: "v",
    mediaIds: ["media"],
    parentId: undefined,
    post,
  });
  await render({ receipt: true });
  expect(dom.document.body.textContent).toBe("");
  await act(async () => {
    receipt.resolve({ id: "created" });
    await first;
  });
  expect(sender.input).toBe("");
  expect(sender.attachments).toHaveLength(0);
  expect(getEddiePreview("v", "media")).toBe(preview);
  expect(getEddiePreview("other", "media")).toBeUndefined();
  expect(firstEddieChange("created", 1)).toBe(true);
  expect(firstEddieChange("created", 1)).toBe(false);
  expect(firstEddieChange("created", -1)).toBe(true);
});

test("switching accounts invalidates a pending send even after switching back", async () => {
  const uploadDone = Promise.withResolvers<{
    mediaId: string;
    status: string;
  }>();
  upload.mockImplementationOnce(() => uploadDone.promise);
  await render({ postId: "switched" });
  await act(() => {
    sender.setInput("Unsent");
    void sender.startUpload([image]);
  });
  let queued: ReturnType<typeof sender.send> | undefined;
  await act(() => {
    queued = sender.send({ id: "switched" } as PostData);
  });
  await render({ viewerId: "other", postId: "switched" });
  expect(dom.document.body.textContent).toBe("");
  expect(sender.attachments).toHaveLength(0);
  expect(sender.input).toBe("");
  await render({ postId: "switched" });
  expect(await queued).toBeNull();
  await act(async () => {
    uploadDone.resolve({ mediaId: "stale", status: "READY" });
    await uploadDone.promise;
  });
  expect(publish).not.toHaveBeenCalled();
  expect(sender.input).toBe("Unsent");
  expect(sender.pending).toBe(false);
  expect(sender.attachments[0]?.mediaId).toBeUndefined();
  await act(async () => {
    await sender.send({ id: "switched" } as PostData);
  });
  expect(upload).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledTimes(1);
});

test("switching accounts while a GIF downloads prevents upload and publication", async () => {
  const original = globalThis.fetch;
  const file = Promise.withResolvers<Response>();
  Object.assign(globalThis, { fetch: () => file.promise });
  try {
    await render({ postId: "gif-switch" });
    await act(() =>
      sender.startGif({
        id: "old",
        preview: "https://example.test/g.gif",
        slug: "g",
        title: "G",
        url: "https://example.test/full.gif",
      })
    );
    let queued: ReturnType<typeof sender.send> | undefined;
    await act(() => {
      queued = sender.send({ id: "gif-switch" } as PostData);
    });
    await render({ postId: "gif-switch", viewerId: "other" });
    expect(await queued).toBeNull();
    await act(async () => {
      file.resolve(new Response("gif"));
      await file.promise;
    });
    expect(upload).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  } finally {
    Object.assign(globalThis, { fetch: original });
  }
});

test("failed upload and failed publish both retain the reply, retry reuses finalized media", async () => {
  upload.mockImplementationOnce(() =>
    Promise.resolve({
      mediaId: "bad",
      status: "REJECTED",
    })
  );
  publish.mockImplementationOnce(() => Promise.reject(new Error("offline")));
  await render({ parentId: "reply" });
  await act(async () => {
    sender.setInput("Keep this");
    await sender.startUpload([image]);
  });
  expect(sender.attachments[0]?.mediaId).toBeUndefined();
  await act(async () => {
    await sender.startUpload([image]);
  });
  expect(toast).toHaveBeenCalled();
  expect(upload).toHaveBeenCalledTimes(1);
  await act(async () => {
    expect(await sender.send(post)).toBeNull();
  });
  expect(sender.input).toBe("Keep this");
  expect(sender.attachments[0]?.mediaId).toBe("media");
  expect(sender.pending).toBe(false);
  expect(dom.document.body.textContent).toBe("");
  await render();
  expect(sender.input).toBe("");
  await render({ parentId: "reply" });
  await act(async () => {
    await sender.send(post);
  });
  expect(upload).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledTimes(2);
  expect(sender.input).toBe("");
});

test("GIF-only Send can be queued before the download resolves, failed bytes never send empty text", async () => {
  const original = globalThis.fetch;
  const file = Promise.withResolvers<Response>();
  Object.assign(globalThis, { fetch: () => file.promise });
  try {
    await render({ postId: "gif" });
    await act(() =>
      sender.startGif({
        id: "g",
        preview: "https://example.test/g.gif",
        slug: "g",
        title: "G",
        url: "https://example.test/full.gif",
      })
    );
    let result: ReturnType<typeof sender.send> | undefined;
    await act(() => {
      result = sender.send({ id: "gif" } as PostData);
    });
    expect(dom.document.body.textContent).toBe("https://example.test/g.gif");
    await act(async () => {
      file.resolve(new Response(null, { status: 503 }));
      expect(await result).toBeNull();
    });
    expect(sender.pending).toBe(false);
    expect(sender.attachments).toHaveLength(1);
    expect(publish).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  } finally {
    Object.assign(globalThis, { fetch: original });
  }
});

const draft = {
  mediaId: "owned",
  postId: "post",
  parentId: "reply",
  viewerId: "viewer",
};
function echo(submissionId?: string) {
  return {
    id: "committed",
    submissionId,
    postId: draft.postId,
    parentId: draft.parentId,
    user: { id: draft.viewerId },
    attachments: [{ id: draft.mediaId }],
  };
}

test("two sends sharing one upload cannot acknowledge each other", async () => {
  const receipts = createEddieReceipts<ReturnType<typeof echo>>();
  const failed = Promise.withResolvers<never>();
  const confirmed = Promise.withResolvers<never>();
  let sent: string | undefined;
  const first = receipts.publish(draft, (submissionId) => {
    sent = submissionId;
    return confirmed.promise;
  });
  const other = receipts.publish(
    { ...draft, parentId: "other" },
    (submissionId) => {
      expect(submissionId).toBeDefined();
      expect(submissionId).not.toBe(sent);
      return failed.promise;
    }
  );
  expect(sent).toBeDefined();
  receipts.observe(echo(sent));
  failed.reject(new Error("media unavailable"));
  await expect(other).rejects.toThrow("media unavailable");
  confirmed.reject(new Error("lost response"));
  expect(await first).toEqual(echo(sent));
});

test("wrong author, post, parent, attachment or submission cannot clear an unsent draft", async () => {
  const receipts = createEddieReceipts<ReturnType<typeof echo>>();
  await expect(
    receipts.publish(draft, (submissionId) => {
      const comment = echo(submissionId);
      receipts.observe({ ...comment, user: { id: "other" } });
      receipts.observe({ ...comment, postId: "other" });
      receipts.observe({ ...comment, parentId: "other" });
      receipts.observe({ ...comment, attachments: [{ id: "other" }] });
      receipts.observe(echo());
      receipts.observe(echo(crypto.randomUUID()));
      return Promise.reject(new Error("connection reset"));
    })
  ).rejects.toThrow("connection reset");
});

test("Zeph-only Eddie sends a viewer-bound WebP with no caption", async () => {
  const original = globalThis.fetch;
  const [sticker] = ZEPH_STICKERS;
  const asset = mock(() => Promise.resolve(new Response("artwork")));
  Object.assign(globalThis, { fetch: asset });
  try {
    await render({ postId: "zeph" });
    await act(() => sender.startSticker(sticker));
    await act(async () => {
      await sender.send({ id: "zeph" } as PostData);
    });
    expect(asset).toHaveBeenCalledWith(sticker.path, expect.anything());
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({ type: "image/webp", name: "01-wave.webp" }),
      expect.objectContaining({ purpose: "comment", expectedViewerId: "v" })
    );
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ content: "", mediaIds: ["media"] })
    );
  } finally {
    Object.assign(globalThis, { fetch: original });
  }
});
