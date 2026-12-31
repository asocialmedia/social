import { expect, test } from "bun:test";

import { createDraftDelivery } from "./draft-delivery";

test("lost acknowledgements reuse the logical ID until the draft changes or completes", async () => {
  const draft = createDraftDelivery(() => crypto.randomUUID());
  const ids: string[] = [];
  const payload = { type: "text", content: "hello" } as const;
  const send = (body: unknown, id: string) => {
    ids.push(id);
    expect(body).toBeDefined();
    return ids.length < 3
      ? Promise.reject(new Error("ack lost"))
      : Promise.resolve();
  };
  await expect(draft.deliver(payload, send)).rejects.toThrow("ack lost");
  await expect(draft.deliver({ ...payload }, send)).rejects.toThrow("ack lost");
  await draft.deliver({ ...payload, content: "changed" }, send);
  expect(ids[0]).toBe(ids[1]);
  expect(ids[1]).not.toBe(ids[2]);
  draft.clear();
  await draft.deliver(payload, send);
  expect(ids[3]).not.toBe(ids[0]);
});

test("retrying the attachment skips a completed post", async () => {
  const draft = createDraftDelivery(() => crypto.randomUUID());
  const post = { type: "post", postId: "post" } as const;
  const media = {
    type: "media",
    attachments: [{ kind: "image", url: "/api/media/photo" }],
  } as const;
  const ids: string[] = [];
  const send = (_payload: unknown, id: string) => {
    ids.push(id);
    return ids.length === 2
      ? Promise.reject(new Error("lost"))
      : Promise.resolve();
  };
  await draft.deliver(post, send);
  await expect(
    draft.deliver({ ...media, attachments: [...media.attachments] }, send)
  ).rejects.toThrow("lost");
  await draft.deliver(post, send);
  await draft.deliver({ ...media, attachments: [...media.attachments] }, send);
  expect(ids).toHaveLength(3);
  expect(ids[1]).toBe(ids[2]);
});
