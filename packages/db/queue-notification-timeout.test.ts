import { expect, mock, test } from "bun:test";

test("notification producers settle concurrent sends against a silent Redis server", async () => {
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data() {
        // Accept commands without responding, including the first Redis handshake.
      },
    },
  });
  mock.module("./keys", () => ({
    keys: { REDIS_URL: `redis://127.0.0.1:${server.port}/0` },
  }));
  const { closeQueueConnections, enqueueMessagePush } = await import("./queue");
  try {
    const results = await Promise.race([
      Promise.allSettled([
        enqueueMessagePush("message", "one"),
        enqueueMessagePush("message", "two"),
      ]),
      Bun.sleep(5000).then(() => null),
    ]);
    expect(results?.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  } finally {
    server.stop(true);
    await closeQueueConnections();
  }
}, 10_000);
