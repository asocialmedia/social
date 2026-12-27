import { Agent, fetch as dispatchFetch } from "undici/index.js";

const sockets = {
  directory: new Agent({
    connect: { socketPath: "/run/asm-directory/service.sock" },
  }),
  relay: new Agent({ connect: { socketPath: "/run/asm-relay/service.sock" } }),
};

export function privateRequest(
  service: keyof typeof sockets | "erase",
  port: number,
  options: {
    body: string;
    headers: Record<string, string>;
    signal: AbortSignal;
  }
) {
  const endpoint = {
    relay: "/v1",
    directory: "/v1/witness",
    erase: "/v1/erase-account",
  }[service];
  const url = `http://127.0.0.1:${port}${endpoint}`;
  const request = {
    ...options,
    cache: "no-store",
    method: "POST",
    redirect: "error",
  } as const;
  if (process.env.ASM_PRIVATE_TRANSPORT === "unix") {
    return dispatchFetch(url, {
      ...request,
      dispatcher: sockets[service === "erase" ? "relay" : service],
    });
  }
  if (service === "erase") {
    throw new Error("Erasure requires a local socket");
  }
  return fetch(url, request);
}
