import { expect, test } from "bun:test";

import {
  createMessageSubmissions,
  discardSubmission,
  settleSubmission,
  releaseFailedUploads,
  submissionScope,
  startSubmission,
} from "./message-submissions";

const draft = {
  attachments: [],
  caption: "submitted text",
  replyTo: { id: "first-message", senderId: "peer" },
};
const key = "account:chat";
const nextId = () => "delivery-id";

test("a reopened chat can retry a failed submission with its original delivery ID", async () => {
  const store = createMessageSubmissions();
  const first = startSubmission(store, key, draft, nextId);
  if (!first) {
    throw new Error("The initial submission did not start");
  }
  const attempts: string[] = [];
  const payload = { content: draft.caption, type: "text" } as const;
  const send = (_payload: unknown, id: string) => {
    attempts.push(id);
    return attempts.length === 1
      ? Promise.reject(new Error("ack lost"))
      : Promise.resolve();
  };
  expect(startSubmission(store, key, draft, nextId)).toBeUndefined();
  await expect(first.delivery.deliver(payload, send)).rejects.toThrow(
    "ack lost"
  );
  settleSubmission(store, key, first, true);

  const reopenedSnapshot = store.getState().entries.get(key);
  expect(reopenedSnapshot).toMatchObject({ draft, status: "failed" });
  expect(store.getState().entries.get("other-account:chat")).toBeUndefined();
  const retry = startSubmission(store, key, undefined, () => "new-delivery-id");
  if (!retry) {
    throw new Error("The reopened submission did not retry");
  }
  await retry.delivery.deliver(payload, send);
  expect(attempts).toEqual(["delivery-id", "delivery-id"]);
  settleSubmission(store, key, retry, false);
  expect(store.getState().entries.has(key)).toBe(false);
});

test("discard and session clear prevent an old send from restoring a submission", () => {
  const store = createMessageSubmissions();
  const first = startSubmission(store, key, draft, nextId);
  if (!first) {
    throw new Error("The initial submission did not start");
  }
  expect(discardSubmission(store, key)).toBeUndefined();
  settleSubmission(store, key, first, true);
  expect(discardSubmission(store, key)).toEqual(draft);

  const next = startSubmission(store, key, draft, nextId);
  if (!next) {
    throw new Error("The next submission did not start");
  }
  settleSubmission(store, key, first, true);
  expect(store.getState().entries.get(key)).toBe(next);
  store.setState({ entries: new Map() });
  settleSubmission(store, key, next, true);
  expect(store.getState().entries.has(key)).toBe(false);
});

const photo = (mediaId: string, owned = true) => ({
  error: null,
  file: {
    mimeType: "image/jpeg",
    name: "photo.jpg",
    size: 10,
    uri: "file://photo",
  },
  id: mediaId,
  mediaId,
  owned,
  progress: null,
});

test("logout releases only failed owned uploads for the departing account and origin", async () => {
  const store = createMessageSubmissions();
  const scope = submissionScope("https://asm.test", "reader");
  function submit(
    room: string,
    attachments: ReturnType<typeof photo>[],
    failed: boolean
  ) {
    const submission = startSubmission(
      store,
      room,
      { ...draft, attachments },
      nextId
    );
    if (!submission) {
      throw new Error("Missing submission");
    }
    if (failed) {
      settleSubmission(store, room, submission, true);
    }
  }
  submit(
    `${scope}first`,
    [photo("fresh"), photo("reused", false), photo("busy")],
    true
  );
  submit(`${scope}second`, [photo("fresh"), photo("another")], true);
  submit(`${scope}third`, [photo("busy"), photo("sending")], false);
  submit(
    `${submissionScope("https://asm.test", "reader2")}room`,
    [photo("other")],
    true
  );
  submit(
    `${submissionScope("https://other.test", "reader")}room`,
    [photo("other-origin")],
    true
  );
  const discarded: string[] = [];
  await releaseFailedUploads(store, scope, (id) => {
    discarded.push(id);
    return id === "fresh"
      ? Promise.reject(new Error("offline"))
      : Promise.resolve();
  });
  expect(discarded).toEqual(["fresh", "another"]);
});
