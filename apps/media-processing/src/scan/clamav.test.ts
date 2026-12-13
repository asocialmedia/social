import { describe, expect, test } from "bun:test";
import { once } from "node:events";
import { createServer } from "node:net";

import {
  assertClamAvReady,
  ClamAvUnavailableError,
  parseResponse,
  scanStream,
} from "./clamav";

describe("clamd response parsing", () => {
  test("clean verdicts", () => {
    expect(parseResponse("stream: OK\0")).toEqual({ clean: true });
    expect(parseResponse("OK\0")).toEqual({ clean: true });
  });

  test("signature detections extract the name", () => {
    const verdict = parseResponse("stream: Eicar-Test-Signature FOUND\0");
    expect(verdict.clean).toBe(false);
    expect(verdict.signature).toBe("Eicar-Test-Signature");
  });

  test("unrecognized responses throw instead of passing silently", () => {
    expect(() => parseResponse("UNKNOWN PROTOCOL STATE\0")).toThrow();
    expect(() => parseResponse("\0")).toThrow();
  });
});

test("bounds a scan when the input stream stalls without a verdict", async () => {
  const server = createServer();
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP address.");
  }
  const input = new ReadableStream<Uint8Array>({});
  try {
    await expect(
      scanStream(input, 100, { host: "127.0.0.1", port: address.port })
    ).rejects.toThrow("clamd INSTREAM exchange exceeded");
    expect(input.locked).toBe(false);
  } finally {
    server.close();
  }
});

test("an empty daemon reply is retryable and cannot pass a scan", async () => {
  const server = createServer((socket) => socket.end());
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP address.");
  }
  try {
    const input = new Response("scan fixture").body;
    if (!input) {
      throw new Error("Expected a readable body.");
    }
    await expect(
      scanStream(input, 2000, { host: "127.0.0.1", port: address.port })
    ).rejects.toBeInstanceOf(ClamAvUnavailableError);
  } finally {
    server.close();
  }
});

test("readiness requires a scanner verdict when scanning is configured", async () => {
  let reply = "stream: OK\0";
  const server = createServer((socket) => {
    let received = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      received = Buffer.concat([
        received,
        typeof chunk === "string" ? Buffer.from(chunk) : chunk,
      ]);
      if (
        received.length >= 17 &&
        received.readUInt32BE(received.length - 4) === 0
      ) {
        socket.end(reply);
      }
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP address.");
  }
  const config = { host: "127.0.0.1", port: address.port, required: true };
  try {
    await expect(assertClamAvReady(config)).resolves.toBeUndefined();
    reply = "stream: Fixture FOUND\0";
    await expect(assertClamAvReady(config)).rejects.toThrow(
      "clamd rejected the readiness sample"
    );
    reply = "";
    await expect(assertClamAvReady(config)).rejects.toBeInstanceOf(
      ClamAvUnavailableError
    );
  } finally {
    server.close();
  }
});

test("missing scanner configuration is only allowed when scanning is optional", async () => {
  const config = { host: undefined, port: 3310, required: false };
  await expect(assertClamAvReady(config)).resolves.toBeUndefined();
  await expect(
    assertClamAvReady({ ...config, required: true })
  ).rejects.toThrow("scanning required but CLAMAV_HOST is unset");
});
