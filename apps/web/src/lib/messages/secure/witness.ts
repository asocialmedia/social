import { relayCredential } from "@asm/config/relay-credential";

import { directoryLabel } from "./directory";

export async function directoryHeader(
  owner: string,
  nonce: string,
  relayToken: string
) {
  const {
    ASM_DIRECTORY_PORT: port,
    ASM_DIRECTORY_TOKEN: inline,
    ASM_DIRECTORY_TOKEN_FILE: file,
  } = process.env;
  if (
    port === undefined &&
    inline === undefined &&
    file === undefined &&
    process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY === undefined
  ) {
    return null;
  }
  const token = await relayCredential(inline, file);
  if (
    !token ||
    token === relayToken ||
    !port ||
    !/^[1-9]\d{0,4}$/u.test(port) ||
    Number(port) > 65_535
  ) {
    throw new Error("Directory unavailable");
  }
  const response = await fetch(`http://127.0.0.1:${port}/v1/witness`, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ label: await directoryLabel(owner), nonce }),
  });
  const length = Number(response.headers.get("content-length"));
  if (
    !response.ok ||
    !Number.isInteger(length) ||
    length < 1 ||
    length > 2048
  ) {
    throw new Error("Directory unavailable");
  }
  const proof = await response.text();
  if (proof.length !== length || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(proof)) {
    throw new Error("Invalid evidence");
  }
  return proof;
}
