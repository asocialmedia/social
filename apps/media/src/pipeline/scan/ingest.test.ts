import { expect, test } from "bun:test";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { ClamAvUnavailableError } from "./clamav";
import { ingestBinary, ingestObject } from "./ingest";

const nativeTest = test.skipIf(!ingestBinary);

nativeTest("ingest refuses a partial clean verdict", async () => {
  if (!ingestBinary) {
    throw new Error("missing native worker");
  }
  const path = nodePath.join(tmpdir(), crypto.randomUUID());
  const server = createServer((socket) => {
    socket.once("data", () => socket.end("stream: OK"));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a local port");
    }
    const input = new Blob(["private bytes"]).stream();
    await expect(
      ingestObject({
        binary: ingestBinary,
        path,
        limit: 20,
        scanner: { host: "127.0.0.1", port: address.port },
        source: input,
        timeoutMs: 2000,
      })
    ).rejects.toBeInstanceOf(ClamAvUnavailableError);
    expect(input.locked).toBe(false);
  } finally {
    server.close();
    await Bun.file(path)
      .delete()
      .catch(() => null);
  }
});

nativeTest(
  "a stalled storage stream releases its reader on timeout",
  async () => {
    if (!ingestBinary) {
      throw new Error("missing native worker");
    }
    const path = nodePath.join(tmpdir(), crypto.randomUUID());
    const input = new ReadableStream<Uint8Array>({});
    try {
      await expect(
        ingestObject({
          binary: ingestBinary,
          path,
          limit: 20,
          source: input,
          timeoutMs: 100,
        })
      ).rejects.toThrow();
      expect(input.locked).toBe(false);
    } finally {
      await Bun.file(path)
        .delete()
        .catch(() => null);
    }
  }
);
