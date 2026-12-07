import { afterAll, afterEach, expect, test } from "bun:test";

import {
  closePrisma,
  createSubscriberConnection,
  prisma,
  redis,
} from "@asm/db";
import { FEED_EVENTS_CHANNEL } from "@asm/protocols/discovery";

import { GET, POST } from "./route";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run internal protocol tests with bun run test --integration."
  );
}

const originalToken = process.env.PROTOCOLS_INTERNAL_TOKEN;
const token = "test_internal_protocol_token_32_characters";
afterEach(() => {
  if (originalToken === undefined) {
    delete process.env.PROTOCOLS_INTERNAL_TOKEN;
  } else {
    process.env.PROTOCOLS_INTERNAL_TOKEN = originalToken;
  }
});

afterAll(async () => {
  await closePrisma();
  redis.disconnect();
});

test("missing and invalid service credentials are rejected before registry reads or reconciliation", async () => {
  process.env.PROTOCOLS_INTERNAL_TOKEN = token;
  for (const authorization of [
    undefined,
    "Bearer bad",
    `Bearer ${"x".repeat(token.length)}`,
  ]) {
    const headers = new Headers({ "content-type": "application/json" });
    if (authorization) {
      headers.set("authorization", authorization);
    }
    const request = () =>
      new Request("https://asocialmedia.cc/api/internal/protocols/follows", {
        headers,
      });
    // oxlint-disable-next-line no-await-in-loop -- validate both handlers for each credential fixture.
    const [get, post] = await Promise.all([
      GET(request()),
      POST(new Request(request(), { body: "not even JSON", method: "POST" })),
    ]);
    expect(get.status).toBe(401);
    expect(post.status).toBe(401);
  }
});

test("a valid service bearer token can reconcile reports without a browser install token", async () => {
  process.env.PROTOCOLS_INTERNAL_TOKEN = token;
  const did = `did:plc:${crypto.randomUUID().replaceAll("-", "")}`;
  await prisma.orm.public.ExternalAuthors.create({
    did,
    displayName: "Fixture",
    handle: "fixture.example",
    status: "suspended",
  });
  const subscriber = createSubscriberConnection();
  const notifications: unknown[] = [];
  const barrier = `test:protocols:${crypto.randomUUID()}`;
  const observed = Promise.withResolvers<undefined>();
  subscriber.on("message", (channel, data) => {
    if (channel === barrier) {
      observed.resolve();
    } else {
      notifications.push(JSON.parse(data));
    }
  });
  try {
    await subscriber.subscribe(FEED_EVENTS_CHANNEL, barrier);
    const response = await POST(
      new Request("https://asocialmedia.cc/api/internal/protocols/follows", {
        body: JSON.stringify([{ did, status: "active" }]),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        method: "POST",
      })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(
      await prisma.orm.public.ExternalAuthors.first({ did })
    ).toMatchObject({ status: "active" });
    await redis.publish(barrier, "");
    await observed.promise;
    expect(notifications).toEqual([{ source: "bluesky-following" }]);
  } finally {
    subscriber.disconnect();
    await prisma.orm.public.ExternalAuthors.where({ did }).deleteAndCount();
  }
});
