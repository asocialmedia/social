import { expect, spyOn, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { eraseRelayAccount } from "./relay-erasure";

test("Beta erasure requires a confirmed response and excludes legacy port configuration", async () => {
  const before = { ...process.env };
  const send = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(null, { status: 503 })
  );
  try {
    delete process.env.ASM_RELAY_PORT;
    delete process.env.ASM_RELAY_ERASURE_TOKEN_FILE;
    process.env.ASM_RELAY_ERASURE_TOKEN = randomBytes(32).toString("hex");
    process.env.ASM_RELAY_ERASURE_GATEWAY = "beta";
    await expect(eraseRelayAccount("fixture")).rejects.toThrow(
      "cleanup failed"
    );
    expect(send.mock.calls[0]?.[0]).toBe(
      "https://asocialmedia.cc/api/internal/relay/erase"
    );
    send.mockResolvedValue(new Response(null, { status: 204 }));
    await eraseRelayAccount("fixture");
    process.env.ASM_RELAY_PORT = "9781";
    await expect(eraseRelayAccount("fixture")).rejects.toThrow("Invalid");
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    send.mockRestore();
    for (const key of [
      "ASM_RELAY_PORT",
      "ASM_RELAY_ERASURE_GATEWAY",
      "ASM_RELAY_ERASURE_TOKEN",
      "ASM_RELAY_ERASURE_TOKEN_FILE",
    ]) {
      if (before[key] === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = before[key];
      }
    }
  }
});
