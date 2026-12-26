import { expect, test } from "bun:test";

import { nativeArchive } from "./native-archive";

test("archive viewer stays bound to the enrolled device and only reads selected documents", async () => {
  const device = {
    actor: "alice",
    device: "phone",
    fingerprint: "a".repeat(64),
  };
  const calls: object[] = [];
  const uri = "content://test/file";
  const recipient = `age1${"q".repeat(2000)}`;
  const line = {
    format: "asm-private-text-export-v1" as const,
    sender: "bob",
    sequence: 4,
    id: "hello",
    text: "Hello",
  };
  const client = {
    open: () => Promise.resolve(device),
    mailbox: (_identity: typeof device, _room: string, command: object) => {
      calls.push(command);
      return Promise.resolve(
        "op" in command && command.op === "recipient"
          ? recipient
          : { lines: [line], more: false }
      );
    },
  };
  const reader = nativeArchive(client, "alice", "phone", "room");
  await expect(reader.view("file:///internal")).rejects.toThrow();
  expect(await reader.recipient()).toBe(recipient);
  expect(await reader.view(uri, 5)).toEqual({
    uri,
    lines: [line],
    more: false,
  });
  device.device = "other";
  await expect(reader.view(uri)).rejects.toThrow();
  expect(calls).toEqual([
    { op: "recipient" },
    { op: "viewArchive", uri, before: 5 },
  ]);
});
