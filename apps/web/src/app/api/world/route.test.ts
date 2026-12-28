import { expect, mock, test } from "bun:test";

import type { WorldStory } from "@asm/ui/lib/world-stories";

let allowed = true;
let available = true;
let restoring = false;
let recover = false;
let calls = 0;
const suppressed = new Set<string>();
mock.module("@asm/db", () => ({
  promotionPolicy: () => Promise.resolve({ suppressed }),
  cacheRedis: {
    hmget: () => Promise.resolve([]),
    eval: () => Promise.resolve("1"),
  },
  getClientIpFromRequest: () => "127.0.0.1",
  hashViewerId: () => "guest",
  consumeRateLimitSliding: () =>
    Promise.resolve({ allowed, retryAfterSeconds: 17 }),
}));
mock.module("@/lib/world/feed", () => ({
  worldFeed: (_schedule: unknown, mode: unknown) => {
    calls += 1;
    return {
      restoring,
      stories:
        available || (recover && mode === "restore")
          ? [
              {
                key: "a".repeat(64),
                source: "bbc",
                author: "Staff",
                summary: "The latest reporting from the newsroom.",
                tags: [],
                published: Date.now(),
                title: "Public story",
                image: "https://publisher.example/test.png",
                url: "https://publisher.example/article",
                media: {
                  kind: "video",
                  url: "https://publisher.example/video.mp4",
                },
              } satisfies WorldStory,
            ]
          : [],
      delayed: [],
    };
  },
}));
const { GET, POST } = await import("./route");
const request = new Request("http://localhost/api/world");
test("the public feed rechecks promotion decisions on every read", async () => {
  const result = await GET(request);
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toMatchObject({
    stories: [
      {
        title: "Public story",
        image: `https://asocialmedia.cc/api/world/image?key=${"a".repeat(64)}`,
        media: { kind: "video", url: "https://publisher.example/article" },
      },
    ],
  });
});
test("a late promotion verdict removes the story and prevents counting opens", async () => {
  const key = "a".repeat(64);
  suppressed.add(`world:${key}`);
  try {
    const result = await GET(request);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ stories: [] });
    const blocked = await open(key);
    expect(blocked.status).toBe(404);
  } finally {
    suppressed.clear();
  }
});
test("opens retry cold misses, distinguish pending restoration and keep known-key hits immediate", async () => {
  const key = "a".repeat(64);
  restoring = true;
  try {
    const before = calls;
    const hit = await open(key);
    expect(hit.status).toBe(200);
    expect(calls).toBe(before + 1);
    available = false;
    const pending = await open(key);
    expect(pending.status).toBe(503);
    expect(pending.headers.get("retry-after")).toBe("1");
    expect(pending.headers.get("cache-control")).toBe("no-store");
    recover = true;
    const recovered = await open(key);
    expect(recovered.status).toBe(200);
  } finally {
    restoring = false;
    recover = false;
    available = true;
  }
});
test("limited requests never reach publishers or poison shared caches", async () => {
  allowed = false;
  const before = calls;
  const result = await GET(request);
  allowed = true;
  expect(result.status).toBe(429);
  expect(result.headers.get("retry-after")).toBe("17");
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(calls).toBe(before);
});
test("a total outage is retryable and never cached", async () => {
  available = false;
  const result = await GET(request);
  available = true;
  expect(result.status).toBe(503);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(result.headers.get("retry-after")).toBe("60");
});

test("the local ceiling bounds a burst even if the shared limiter permits every request", async () => {
  const results = await Promise.all(
    Array.from({ length: 64 }, () => GET(request))
  );
  const limited = results.filter((result) => result.status === 429);
  expect(limited.length).toBeGreaterThanOrEqual(4);
  expect(Number(limited[0].headers.get("retry-after"))).toBeGreaterThan(0);
});

function open(key: string, origin = "http://localhost") {
  return POST(
    new Request(`http://localhost/api/world?open=${key}`, {
      method: "POST",
      headers: { origin },
    })
  );
}
test("opens only count same-origin requests for real stories and have their own cap", async () => {
  const key = "a".repeat(64);
  const foreign = await open(key, "https://example.com");
  const malformed = await open("bad");
  const missing = await open("b".repeat(64));
  const valid = await open(key);
  expect(foreign.status).toBe(400);
  expect(malformed.status).toBe(400);
  expect(missing.status).toBe(404);
  expect(await valid.json()).toEqual({ count: 1 });
  const burst = await Promise.all(Array.from({ length: 30 }, () => open(key)));
  expect(burst.at(-1)?.status).toBe(429);
});
