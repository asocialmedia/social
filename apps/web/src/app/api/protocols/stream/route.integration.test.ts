import { afterAll, expect, mock, test } from "bun:test";

import { closePrisma, redis } from "@asm/db";
import { FEED_EVENTS_CHANNEL } from "@asm/protocols/discovery";

// Service-backed coverage for the protocols discovery stream.
// Unit keeps the filter matrix, abort, and unsubscribe contracts against a
// fake subscriber. This file proves connect, real pub/sub delivery, and
// abort cleanup against disposable Redis with no session.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run protocols stream integration tests with bun run test --integration."
  );
}

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve(null),
}));
const { GET } = await import("./route");

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

async function open(): Promise<{
  delivered: () => string;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  response: Response;
}> {
  const controller = new AbortController();
  const response = await GET(
    new Request("http://localhost/api/protocols/stream?locale=en", {
      signal: controller.signal,
    })
  );
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let text = "";
  const drain = (async () => {
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- a stream is read one chunk at a time by definition
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      text += decoder.decode(value, { stream: true });
    }
  })();
  void drain;
  return {
    delivered: () => text,
    reader,
    response,
  };
}

test("connects and forwards a real feed change", async () => {
  const { delivered, reader, response } = await open();
  try {
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    await Bun.sleep(200);
    expect(delivered()).toContain('"source":"connected"');
    await redis.publish(
      FEED_EVENTS_CHANNEL,
      JSON.stringify({ locale: "en", source: "bluesky" })
    );
    await Bun.sleep(600);
    expect(delivered()).toContain('"source":"bluesky"');
  } finally {
    await reader.cancel();
  }
});

test("aborting releases the stream", async () => {
  const controller = new AbortController();
  const response = await GET(
    new Request("http://localhost/api/protocols/stream?locale=en", {
      signal: controller.signal,
    })
  );
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  await Bun.sleep(200);
  controller.abort();
  const { done } = await reader.read();
  expect(done).toBe(true);
});
