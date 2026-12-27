import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { relayCredential } from "@asm/config/relay-credential";

export function relayErasureConfigured() {
  return [
    process.env.ASM_RELAY_ERASURE_GATEWAY,
    process.env.ASM_ERASURE_GATEWAY_TOKEN_FILE,
    process.env.ASM_RELAY_PORT,
    process.env.ASM_RELAY_ERASURE_TOKEN,
    process.env.ASM_RELAY_ERASURE_TOKEN_FILE,
  ].some((value) => value !== undefined);
}

export async function eraseRelayAccount(actor: string) {
  const gateway = process.env.ASM_RELAY_ERASURE_GATEWAY;
  const port = process.env.ASM_RELAY_PORT;
  if (
    (gateway === undefined
      ? process.env.ASM_ERASURE_GATEWAY_TOKEN_FILE !== undefined ||
        !port ||
        !/^[1-9][0-9]{0,4}$/u.test(port) ||
        Number(port) > 65_535
      : gateway !== "beta" || port !== undefined) ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(actor)
  ) {
    throw new Error("Invalid relay erasure configuration");
  }
  const token = await relayCredential(
    process.env.ASM_RELAY_ERASURE_TOKEN,
    process.env.ASM_RELAY_ERASURE_TOKEN_FILE
  );
  if (!token) {
    throw new Error("Relay erasure credential unavailable");
  }
  let authorization = token;
  let proof: string | undefined;
  if (gateway === "beta") {
    const access = await relayCredential(
      undefined,
      process.env.ASM_ERASURE_GATEWAY_TOKEN_FILE
    );
    if (!access || access === token) {
      throw new Error("Independent gateway credential required");
    }
    authorization = access;
    const stamp = Math.floor(Date.now() / 1000);
    const nonce = randomBytes(16).toString("hex");
    const tag = createHmac("sha256", token)
      .update(`asm-erase-v1:${actor}:${stamp}:${nonce}`)
      .digest("hex");
    proof = `${stamp}.${nonce}.${tag}`;
  }
  const response = await fetch(
    gateway === "beta"
      ? "https://asocialmedia.cc/api/internal/relay/erase"
      : `http://127.0.0.1:${port}/v1/erase-account`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${authorization}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ actor, proof }),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    }
  );
  if (response.status !== 204) {
    await response.body?.cancel();
    throw new Error("Relay account cleanup failed");
  }
  if (proof) {
    const receipt = response.headers.get("x-asm-erased");
    const expected = createHmac("sha256", token)
      .update(`asm-erased-v1:${actor}:${proof}`)
      .digest();
    if (
      !receipt ||
      !/^[0-9a-f]{64}$/u.test(receipt) ||
      !timingSafeEqual(expected, Buffer.from(receipt, "hex"))
    ) {
      throw new Error("Missing or invalid relay erasure receipt");
    }
  }
}
