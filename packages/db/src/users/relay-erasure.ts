import { relayCredential } from "@asm/config/relay-credential";

export function relayErasureConfigured() {
  return [
    process.env.ASM_RELAY_ERASURE_GATEWAY,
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
      ? !port || !/^[1-9][0-9]{0,4}$/u.test(port) || Number(port) > 65_535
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
  const response = await fetch(
    gateway === "beta"
      ? "https://asocialmedia.cc/api/internal/relay/erase"
      : `http://127.0.0.1:${port}/v1/erase-account`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ actor }),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    }
  );
  if (response.status !== 204) {
    await response.body?.cancel();
    throw new Error("Relay account cleanup failed");
  }
}
