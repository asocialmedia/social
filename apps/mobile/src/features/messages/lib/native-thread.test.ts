import { expect, test } from "bun:test";

import {
  RejectedBatchError,
  UnverifiedSessionError,
} from "./native-enrollment";
import { ChangedDeviceError, nativeThread } from "./native-thread";

const phone = {
  device: "phone",
  fingerprint: "aa".repeat(32),
  key: "k".repeat(43),
};
const web = {
  device: "web",
  fingerprint: "bb".repeat(32),
  key: "w".repeat(43),
};
const pin = {
  ...web,
  owner: "bob",
  peer: "alice",
  room: "room",
  format: "asm-verify-direct-v1",
};
const code = JSON.stringify(pin);
const ciphertext = "ee".repeat(64);
const packet = { recipient: "bob", device: "web", ciphertext };
const batch = { op: "append", id: "id", expected: 0, packets: [packet] };
function setup() {
  const storage = new Map<string, string>();
  const calls: object[] = [];
  const config = {
    hasHistory: false,
    changed: false,
    fail: "",
    pending: false,
    sender: "web",
  };
  function transport(input: object) {
    calls.push(input);
    if (!("op" in input)) {
      throw new Error("Unexpected command");
    }
    switch (input.op) {
      case "deliveryConsent": {
        return { version: 0, approved: 1, required: 2, mine: true };
      }
      case "clearDelivered": {
        return { cleared: 2 };
      }
      case "devices": {
        return {
          devices: config.changed ? [{ ...web, key: phone.key }] : [web],
        };
      }
      case "publish": {
        return { ok: true };
      }
      case "claim": {
        return { prekey: ciphertext };
      }
      case "read": {
        return {
          head: 1,
          more: false,
          items:
            config.sender === "web"
              ? []
              : [
                  {
                    sender: "bob",
                    senderDevice: config.sender,
                    id: "abc",
                    seq: 1,
                    ciphertext,
                  },
                ],
        };
      }
      case "append": {
        if (config.fail === "rejected") {
          throw new RejectedBatchError("Rejected");
        }
        if (config.fail === "session") {
          throw new UnverifiedSessionError();
        }
        if (config.fail === "timeout") {
          throw new Error("timeout");
        }
        return { seq: batch.expected + 1 };
      }
      default: {
        throw new Error("Unexpected command");
      }
    }
  }
  const thread = () =>
    nativeThread(
      {
        transfer: () => Promise.reject(new Error("Unexpected file")),
        prekey: () => Promise.resolve(new Uint8Array(32)),
        mailbox: (_identity, _room, input) => {
          if (!("op" in input)) {
            throw new Error("Unexpected command");
          }
          if (input.op === "read") {
            return Promise.resolve({
              lines: config.hasHistory
                ? [
                    {
                      id: "saved",
                      sequence: 10,
                      text: "private",
                      sender: "bob",
                      senderDevice: "web",
                      hasAttachment: false,
                    },
                  ]
                : [],
              batch: config.pending ? batch : undefined,
            });
          }
          calls.push(input);
          if (input.op === "history") {
            const total = "before" in input && input.before === 21 ? 20 : 70;
            return Promise.resolve({
              lines: Array.from(
                { length: Math.min(50, total) },
                (_, index) => ({
                  id: String(index),
                  sequence: Math.max(0, total - 50) + index + 1,
                  hasAttachment: false,
                  sender: "bob",
                  senderDevice: "web",
                  text: "saved",
                })
              ),
              more: total > 50,
            });
          }
          if (input.op === "search") {
            return Promise.resolve({ lines: [], more: false });
          }
          if (input.op === "established") {
            return Promise.resolve(false);
          }
          if (input.op === "stage") {
            config.pending = true;
          }
          if (input.op === "confirm" || input.op === "reject") {
            config.pending = false;
          }
          return Promise.resolve(true);
        },
      },
      {
        current: {
          actor: "alice",
          device: phone.device,
          fingerprint: phone.fingerprint,
        },
        code: JSON.stringify({
          ...phone,
          owner: "alice",
          format: "asm-link-device-v1",
        }),
        room: "room",
        request: (input) => Promise.resolve().then(() => transport(input)),
      },
      "bob",
      {
        getItemAsync: (key) => Promise.resolve(storage.get(key) ?? null),
        setItemAsync: (key, value) => {
          storage.set(key, value);
          return Promise.resolve();
        },
      },
      () => "id"
    );
  return { thread, config, calls };
}
test("direct codes are scoped to both accounts, the room and the current directory", async () => {
  const { thread, config, calls } = setup();
  expect(JSON.parse(thread().code)).toEqual({
    ...phone,
    owner: "alice",
    peer: "bob",
    room: "room",
    format: "asm-verify-direct-v1",
  });
  await expect(thread().refresh()).rejects.toThrow();
  for (const patch of [
    { room: "other" },
    { owner: "eve" },
    { peer: "eve" },
    { key: phone.key },
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- Each case uses the same verification store.
    await expect(
      thread().verify(JSON.stringify({ ...pin, ...patch }))
    ).rejects.toThrow();
  }
  await expect(thread().verify([code, code].join("\n"))).rejects.toThrow();
  await thread().verify(code);
  config.changed = true;
  await expect(thread().send("secret")).rejects.toBeInstanceOf(
    ChangedDeviceError
  );
  config.changed = false;
  config.sender = "unknown";
  await expect(thread().refresh()).rejects.toBeInstanceOf(ChangedDeviceError);
  expect(
    calls.some(
      (item) => "op" in item && ["receive", "stage"].includes(String(item.op))
    )
  ).toBe(false);
});
test("send timeout retries identical ciphertext after restart without another encryption", async () => {
  const { thread, config, calls } = setup();
  await thread().verify(code);
  config.fail = "timeout";
  let pending = "";
  await expect(
    thread().send("hello", (id) => {
      pending = id;
    })
  ).rejects.toThrow("timeout");
  expect(pending).toBe(batch.id);
  expect(config.pending).toBe(true);
  config.fail = "";
  const recovered = await thread().refresh();
  expect(recovered.confirmedId).toBe(pending);
  expect(config.pending).toBe(false);
  expect(calls.filter((item) => "op" in item && item.op === "append")).toEqual([
    batch,
    batch,
  ]);
  expect(
    calls.filter((item) => "op" in item && item.op === "stage")
  ).toHaveLength(1);
});
test("an explicitly rejected batch is removed", async () => {
  const { thread, config, calls } = setup();
  await thread().verify(code);
  config.fail = "rejected";
  await expect(thread().send("hello")).rejects.toThrow();
  expect(config.pending).toBe(false);
  expect(calls.at(-1)).toEqual({ op: "reject", id: "id" });
  config.fail = "";
  const refreshed = await thread().refresh();
  expect(refreshed.confirmedId).toBeUndefined();
  const retried = await thread().send("hello");
  expect(retried.confirmedId).toBe(batch.id);
});

test("native text search only opens the local mailbox and does not publish the query", async () => {
  const { thread, calls } = setup();
  await expect(thread().search("x")).rejects.toThrow();
  expect(await thread().search(" Café   HELLO ", 123)).toEqual({
    lines: [],
    before: undefined,
  });
  expect(calls).toEqual([
    { op: "search", tokens: ["cafe", "hello"], before: 123 },
  ]);
});

test("export only addresses a public recipient and a picked directory without relay calls", async () => {
  const { thread, calls } = setup();
  const recipient = `age1${"a".repeat(58)}`;
  const directory = "content://test/tree";
  await expect(
    thread().exportHistory("AGE-SECRET-KEY-1", directory)
  ).rejects.toThrow();
  await expect(
    thread().exportHistory(recipient, "file:///internal")
  ).rejects.toThrow();
  await thread().exportHistory(` ${recipient} `, directory);
  expect(calls).toEqual([{ op: "export", recipient, directory }]);
});

test("session failure after staging recovers on refresh with the same message ID", async () => {
  const { thread, config, calls } = setup();
  await thread().verify(code);
  config.fail = "session";
  let staged = 0;
  await expect(
    thread().send("hello", () => {
      staged += 1;
    })
  ).rejects.toBeInstanceOf(UnverifiedSessionError);
  expect(staged).toBe(1);
  expect(config.pending).toBe(true);
  config.fail = "";
  await thread().refresh();
  await thread().refresh();
  expect(config.pending).toBe(false);
  expect(calls.filter((item) => "op" in item && item.op === "append")).toEqual([
    batch,
    batch,
  ]);
  expect(
    calls.filter((item) => "op" in item && item.op === "confirm")
  ).toHaveLength(1);
});

test("relay removal uses the saved device boundary and leaves pending sends alone", async () => {
  const { thread, calls, config } = setup();
  await expect(thread().clearDelivered()).rejects.toThrow();
  config.hasHistory = true;
  config.pending = true;
  await expect(thread().clearDelivered()).rejects.toThrow();
  expect(calls).toEqual([]);
  config.pending = false;
  expect(await thread().clearDelivered()).toEqual({ cleared: 2 });
  expect(calls).toEqual([{ op: "clearDelivered", through: 10, id: "saved" }]);
  const history = await thread().history();
  expect(history[0].text).toBe("private");
});

test("saved history pages never send a pending batch or consult an unverified device", async () => {
  const { thread, calls, config } = setup();
  config.changed = true;
  config.pending = true;
  const newest = await thread().savedHistory();
  expect(newest.before).toBe(21);
  expect(newest.lines.at(-1)?.sequence).toBe(70);
  const older = await thread().savedHistory(newest.before);
  expect(older.lines[0].sequence).toBe(1);
  expect(older.lines.at(-1)?.sequence).toBe(20);
  expect(older.before).toBeUndefined();
  await expect(thread().savedHistory(0)).rejects.toThrow();
  await expect(thread().savedHistory(20)).rejects.toThrow(
    "Invalid local history"
  );
  expect(config.pending).toBe(true);
  expect(calls.map((command) => "op" in command && command.op)).toEqual([
    "history",
    "history",
    "history",
  ]);
});

test("approving private delivery checks pins again and signs the current DM generation", async () => {
  const { thread, config, calls } = setup();
  await expect(thread().deliveryConsent("approve", 3)).rejects.toThrow();
  await thread().verify(code);
  config.changed = true;
  await expect(thread().deliveryConsent("approve", 3)).rejects.toThrow(
    ChangedDeviceError
  );
  expect(calls).not.toContainEqual(
    expect.objectContaining({ op: "deliveryConsent" })
  );
  config.changed = false;
  expect(await thread().deliveryConsent("approve", 3)).toMatchObject({
    mine: true,
    approved: 1,
  });
  expect(calls.at(-1)).toEqual({
    op: "deliveryConsent",
    action: "approve",
    membershipSeq: 3,
    version: 1,
  });
});
