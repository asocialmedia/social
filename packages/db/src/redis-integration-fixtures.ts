import { createSubscriberConnection, redis } from "./redis";

export async function withoutRedis<T>(run: () => Promise<T>): Promise<T> {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Run outage tests with bun run test --integration.");
  }
  // A real Redis pause outlasts the app client's 3s command timeout.
  await redis.client("PAUSE", 3500, "ALL");
  try {
    return await run();
  } finally {
    const probe = redis.duplicate({ commandTimeout: 5000 });
    try {
      await probe.ping();
    } finally {
      probe.disconnect();
    }
  }
}

export async function captureRedisMessages(
  patterns: string[],
  publish: () => Promise<unknown>
): Promise<[channel: string, message: string][]> {
  const subscriber = createSubscriberConnection();
  const barrier = `test:pubsub:${crypto.randomUUID()}`;
  const messages: [channel: string, message: string][] = [];
  const received = Promise.withResolvers<boolean>();
  subscriber.on("pmessage", (_pattern, channel, message) => {
    if (channel === barrier) {
      received.resolve(true);
    } else {
      messages.push([channel, message]);
    }
  });
  try {
    await subscriber.psubscribe(...patterns, barrier);
    await publish();
    await redis.publish(barrier, "");
    const timeout = setTimeout(
      () =>
        received.reject(
          new Error("Redis subscriber did not receive the barrier")
        ),
      2000
    );
    try {
      await received.promise;
    } finally {
      clearTimeout(timeout);
    }
    return messages;
  } finally {
    subscriber.disconnect();
  }
}
