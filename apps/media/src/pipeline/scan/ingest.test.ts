import { expect, test } from "bun:test";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { ClamAvSizeLimitError, ClamAvUnavailableError } from "./clamav";
import { ingestBinary, ingestObject, IngestSizeMismatchError } from "./ingest";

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

for (const [reply, expected] of [
  ["INSTREAM size limit exceeded. ERROR\0", ClamAvSizeLimitError],
  ["INSTREAM size limit exceeded. ERROR", ClamAvUnavailableError],
  ["stream: OK\0", ClamAvUnavailableError],
] as const) {
  nativeTest(`early scanner close with ${JSON.stringify(reply)}`, async () => {
    if (!ingestBinary) {
      throw new Error("missing native worker");
    }
    const path = nodePath.join(tmpdir(), crypto.randomUUID());
    const server = createServer((socket) => {
      socket.on("error", () => socket.destroy());
      socket.once("data", () => socket.end(reply, () => socket.destroy()));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const chunk = new Uint8Array(128 * 1024);
    let sent = 0;
    const limit = 64 * 1024 * 1024;
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
        sent += chunk.length;
        if (sent >= limit) {
          controller.close();
        }
      },
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Expected a local port");
      }
      await expect(
        ingestObject({
          binary: ingestBinary,
          path,
          limit,
          source,
          scanner: { host: "127.0.0.1", port: address.port },
          timeoutMs: 3000,
        })
      ).rejects.toBeInstanceOf(expected);
      expect(source.locked).toBe(false);
      expect(sent).toBeLessThan(limit);
    } finally {
      server.close();
      await Bun.file(path)
        .delete()
        .catch(() => null);
    }
  });
}

nativeTest("a declared size overrun is a permanent input error", async () => {
  if (!ingestBinary) {
    throw new Error("missing native worker");
  }
  const path = nodePath.join(tmpdir(), crypto.randomUUID());
  const server = createServer((socket) => socket.resume());
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a local port");
    }
    await expect(
      ingestObject({
        binary: ingestBinary,
        path,
        limit: 3,
        source: new Blob(["long"]).stream(),
        scanner: { host: "127.0.0.1", port: address.port },
        timeoutMs: 2000,
      })
    ).rejects.toBeInstanceOf(IngestSizeMismatchError);
  } finally {
    server.close();
    await Bun.file(path)
      .delete()
      .catch(() => null);
  }
});
