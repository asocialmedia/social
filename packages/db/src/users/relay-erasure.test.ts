import { expect, spyOn, test } from "bun:test";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eraseRelayAccount } from "./relay-erasure";

test("Beta erasure requires a confirmed response and excludes legacy port configuration", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "asm-erase-"));
  const before = { ...process.env };
  const send = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(null, { status: 503 })
  );
  try {
    delete process.env.ASM_RELAY_PORT;
    delete process.env.ASM_RELAY_ERASURE_TOKEN_FILE;
    const secret = randomBytes(32).toString("hex");
    process.env.ASM_RELAY_ERASURE_TOKEN = secret;
    process.env.ASM_ERASURE_GATEWAY_TOKEN_FILE = path.join(
      directory,
      "gateway"
    );
    writeFileSync(
      process.env.ASM_ERASURE_GATEWAY_TOKEN_FILE,
      randomBytes(32).toString("hex"),
      { mode: 0o600 }
    );
    process.env.ASM_RELAY_ERASURE_GATEWAY = "beta";
    await expect(eraseRelayAccount("fixture")).rejects.toThrow(
      "cleanup failed"
    );
    expect(send.mock.calls[0]?.[0]).toBe(
      "https://asocialmedia.cc/api/internal/relay/erase"
    );
    send.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(eraseRelayAccount("fixture")).rejects.toThrow("receipt");
    send.mockImplementationOnce(
      Object.assign(
        (...[, init]: Parameters<typeof fetch>) => {
          const { proof } = JSON.parse(String(init?.body));
          const receipt = createHmac("sha256", secret)
            .update(`asm-erased-v1:fixture:${proof}`)
            .digest("hex");
          return Promise.resolve(
            new Response(null, {
              status: 204,
              headers: { "x-asm-erased": receipt },
            })
          );
        },
        { preconnect: fetch.preconnect }
      )
    );
    await eraseRelayAccount("fixture");
    expect(JSON.stringify(send.mock.calls).includes(secret)).toBe(false);
    process.env.ASM_RELAY_PORT = "9781";
    await expect(eraseRelayAccount("fixture")).rejects.toThrow("Invalid");
    expect(send).toHaveBeenCalledTimes(3);
  } finally {
    send.mockRestore();
    rmSync(directory, { recursive: true, force: true });
    for (const key of [
      "ASM_ERASURE_GATEWAY_TOKEN_FILE",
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
