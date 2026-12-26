import { test, expect } from "bun:test";

import { IDBFactory } from "fake-indexeddb";

import { createArchiveReceiver } from "./encrypted-download";
import { deviceTransferKey, forgetDeviceTransferKey } from "./transfer-key";

test("transfer keys persist per account, converge across tabs and can be forgotten", async () => {
  const factory = new IDBFactory();
  const recipient = async (id: string) => {
    const key = await deviceTransferKey(id, factory);
    expect(key.extractable).toBe(false);
    const receiver = await createArchiveReceiver(key);
    return receiver.recipient;
  };
  const [one, two, other] = await Promise.all([
    recipient("first"),
    recipient("first"),
    recipient("second"),
  ]);
  expect(one).toBe(two);
  expect(other).not.toBe(one);
  await forgetDeviceTransferKey("first", factory);
  expect(await recipient("first")).not.toBe(one);
  expect(await recipient("second")).toBe(other);
});
