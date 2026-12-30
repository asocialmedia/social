// Network fixtures deliberately preserve asynchronous fetch behavior.
// oxlint-disable require-await, promise/avoid-new, unicorn/no-await-expression-member
import { expect, mock, test } from "bun:test";

import { BlueskyClient } from "@asm/protocols/bluesky";
import type { ProtocolDiagnostic } from "@asm/protocols/contracts";

import { readConfig } from "../runtime/config";
import { fetchMastodon } from "./mastodon-read";
import { approvePublicSubjects } from "./mastodon-subjects";
import { createReadWorkerApp } from "./read-worker";
import { publicReadTarget } from "./read-worker-policy";
import { createReadWorkerPool } from "./read-worker-pool";
import { createWorkerReader } from "./worker-reader";

const token = "read_worker_test_token_01234567890123456789";
const node = { id: "us-east", token, url: "https://worker.example" };
const profile =
  "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=did:plc:alice";
const search = "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=hello";
const throttledFeed =
  "https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:alice/app.bsky.feed.generator/example";
const logger = () => ({
  debug: mock(),
  error: mock(),
  info: mock(),
  warn: mock(),
});
const response = (value: unknown, status = 200) =>
  Response.json(value, { headers: { "x-asm-read-worker": "1" }, status });
const request = (url: string, credential = token) =>
  new Request(
    `https://worker.example/v1/worker/read?${new URLSearchParams({ url })}`,
    { headers: { authorization: `Bearer ${credential}` } }
  );

test("one worker's search denial retries locally and leaves its profile capacity available", async () => {
  let remoteSearches = 0;
  let remoteProfiles = 0;
  const pool = createReadWorkerPool({
    fetch: async (raw) => {
      if (raw.startsWith(node.url)) {
        const upstream = new URL(raw).searchParams.get("url") ?? "";
        if (upstream.includes("searchPosts")) {
          remoteSearches += 1;
          return Response.json(
            { error: "Forbidden" },
            {
              headers: {
                "x-asm-read-worker": "1",
                "x-asm-upstream-status": "403",
              },
              status: 403,
            }
          );
        }
        remoteProfiles += 1;
      }
      return response({ posts: [] });
    },
    logger: logger(),
    nodes: [node],
  });
  await pool.fetch(profile, {});
  expect((await pool.fetch(search, {})).status).toBe(200);
  expect((await pool.fetch(search, {})).status).toBe(200);
  await pool.fetch(profile, {});
  expect(remoteSearches).toBe(1);
  expect(remoteProfiles).toBe(1);
});

test("read workers start without Redis and reject coordinator dependencies", () => {
  expect(
    readConfig({
      NODE_ENV: "production",
      PROTOCOLS_MODE: "read-worker",
      PROTOCOLS_WORKER_TOKEN: token,
    }).mode
  ).toBe("read-worker");
  expect(readConfig({}).workers).toEqual([]);
  for (const extra of [
    { PROTOCOLS_JETSTREAM_ENABLED: "true" },
    { PROTOCOLS_READ_WORKERS: JSON.stringify([node]) },
    { PROTOCOLS_WORKER_TOKEN: "short" },
  ]) {
    expect(() =>
      readConfig({
        PROTOCOLS_MODE: "read-worker",
        PROTOCOLS_WORKER_TOKEN: token,
        ...extra,
      })
    ).toThrow();
  }
  const background = readConfig({
    NODE_ENV: "production",
    PROTOCOLS_INGESTION_QUEUE_ENABLED: "true",
    PROTOCOLS_MODE: "read-worker",
    PROTOCOLS_WORKER_TOKEN: token,
    REDIS_URL: "redis://localhost",
  });
  expect(background.ingestionQueueEnabled).toBe(true);
  expect(() =>
    readConfig({ NODE_ENV: "production", PROTOCOLS_INTERNAL_TOKEN: token })
  ).toThrow("REDIS_URL");
});

test("repeated regional search denials pause that operation while preserving healthy local reads", async () => {
  let remoteSearches = 0;
  let remoteProfiles = 0;
  const pool = createReadWorkerPool({
    fetch: async (raw) => {
      if (raw.startsWith(node.url)) {
        const upstream = new URL(raw).searchParams.get("url") ?? "";
        if (upstream.includes("searchPosts")) {
          remoteSearches += 1;
          return response({ error: "Forbidden" }, 403);
        }
        remoteProfiles += 1;
      }
      return response({ posts: [] });
    },
    logger: logger(),
    nodes: [node],
  });
  await pool.fetch(profile, {});
  for (let index = 0; index < 8; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- denials must accumulate before the next recovery decision.
    expect((await pool.fetch(`${search}&since=${index}`, {})).status).toBe(200);
  }
  expect(remoteSearches).toBe(3);
  await pool.fetch(profile, {});
  expect(remoteProfiles).toBe(1);
});

test("concurrent denials of one cursor cannot pause unrelated searches", async () => {
  const entered = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  let denied = 0;
  let healthy = 0;
  const pool = createReadWorkerPool({
    fetch: async (raw) => {
      if (raw.startsWith(node.url)) {
        const upstream = new URL(raw).searchParams.get("url") ?? "";
        if (upstream.includes("cursor=denied")) {
          denied += 1;
          if (denied === 3) {
            entered.resolve();
          }
          await release.promise;
          return response({ error: "Forbidden" }, 403);
        }
        if (upstream.includes("searchPosts")) {
          healthy += 1;
        }
      }
      return response({ posts: [] });
    },
    logger: logger(),
    nodes: [node],
  });
  await pool.fetch(profile, {});
  const reads = Array.from({ length: 6 }, () =>
    pool.fetch(`${search}&cursor=denied`, {})
  );
  await entered.promise;
  release.resolve();
  await Promise.all(reads);
  const results = await Promise.all([
    pool.fetch(`${search}&since=fresh-a`, {}),
    pool.fetch(`${search}&since=fresh-b`, {}),
  ]);
  expect(results.map((result) => result.status)).toEqual([200, 200]);
  expect(healthy).toBeGreaterThan(0);
});

test("a denied search cursor cannot cool down another topic or a fresh date window", async () => {
  const remote: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (raw) => {
      if (raw.startsWith(node.url)) {
        const upstream = new URL(raw).searchParams.get("url") ?? "";
        remote.push(upstream);
        if (upstream.includes("cursor=denied")) {
          return response({ error: "Forbidden" }, 403);
        }
      }
      return response({ posts: [] });
    },
    logger: logger(),
    nodes: [node],
  });
  await pool.fetch(profile, {});
  const denied = `${search}&cursor=denied`;
  await pool.fetch(denied, {});
  await pool.fetch(denied, {});
  await pool.fetch(`${search}&since=2026-10-23T00%3A00%3A00Z`, {});
  await pool.fetch(`${search}&since=2026-10-23T00%3A00%3A00Z`, {});
  expect(remote.filter((url) => url.includes("cursor=denied"))).toHaveLength(1);
  expect(remote.some((url) => url.includes("since="))).toBe(true);
});

test("distinct denied pagination cursors leave search heads and date windows available on both nodes", async () => {
  const pool = createReadWorkerPool({
    fetch: async (raw) => {
      const target = raw.startsWith(node.url)
        ? new URL(new URL(raw).searchParams.get("url") ?? "")
        : new URL(raw);
      return target.searchParams.has("cursor")
        ? response({ error: "Forbidden" }, 403)
        : response({ posts: [] });
    },
    logger: logger(),
    nodes: [node],
  });
  for (let index = 0; index < 3; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- distinct denied pages accumulate before the recovery reads.
    const denied = await pool.fetch(`${search}&cursor=denied-${index}`, {});
    expect(denied.status).toBe(403);
  }
  expect((await pool.fetch(search, {})).status).toBe(200);
  expect(
    (await pool.fetch(`${search}&since=2026-10-23T00%3A00%3A00Z`, {})).status
  ).toBe(200);
  expect(
    pool
      .status()
      .every(
        (entry) =>
          !Object.keys(entry.cooldowns).some((key) =>
            key.includes("searchPosts")
          )
      )
  ).toBe(true);
});

test("non-JSON upstream denials stay restricted and a generator's 401 cannot disable unrelated worker capacity", async () => {
  const denied = createReadWorkerPool({
    fetch: async () => new Response("<html>Forbidden</html>", { status: 403 }),
    logger: logger(),
    nodes: [],
  });
  expect((await denied.fetch(search, {})).status).toBe(403);
  const fetcher = mock(async (url: string) =>
    url.startsWith(node.url)
      ? Response.json(
          { error: "AuthRequired" },
          {
            headers: {
              "x-asm-read-worker": "1",
              "x-asm-upstream-status": "401",
            },
            status: 401,
          }
        )
      : response({ did: "did:plc:alice" })
  );
  const pool = createReadWorkerPool({
    fetch: fetcher,
    logger: logger(),
    nodes: [node],
  });
  await pool.fetch(profile, {});
  const feed =
    "https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:test/app.bsky.feed.generator/private";
  expect((await pool.fetch(feed, {})).status).toBe(401);
  expect(
    pool.status().find((entry) => entry.id === node.id)?.cooldowns[
      "https://public.api.bsky.app"
    ]
  ).toBeUndefined();
});

test("search cooldowns stay private and cannot evict origin backoff", async () => {
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      calls.push(url);
      return response({}, url === profile ? 429 : 503);
    },
    logger: logger(),
    nodes: [],
  });
  await pool.fetch(profile, {});
  for (let index = 0; index < 520; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- populate more cooldowns than the map limit without saturating active read capacity.
    await pool.fetch(`${search}&cursor=private-${index}`, {});
  }
  const status = pool.status();
  expect(status[0]?.cooldowns["https://public.api.bsky.app"]).toBeGreaterThan(
    Date.now()
  );
  expect(JSON.stringify(status)).not.toContain("private-");
  const before = calls.filter((url) => url === profile).length;
  const paused = await pool.fetch(profile, {});
  expect(paused.status).toBe(429);
  expect(Number(paused.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(calls.filter((url) => url === profile)).toHaveLength(before);
});

test("node configuration rejects duplicate, insecure and credential-bearing origins without exposing secrets", () => {
  expect(
    readConfig({ PROTOCOLS_READ_WORKERS: JSON.stringify([node]) }).workers
  ).toEqual([node]);
  for (const value of [
    [node, node],
    [{ ...node, id: "local" }],
    [{ ...node, url: "http://worker.example" }],
    [{ ...node, url: "https://secret@worker.example" }],
    [{ ...node, url: "https://worker.example/path" }],
  ]) {
    expect(() =>
      readConfig({ PROTOCOLS_READ_WORKERS: JSON.stringify(value) })
    ).toThrow();
  }
  expect(() =>
    readConfig({ PROTOCOLS_READ_WORKERS: '{"secret":"exposed' })
  ).toThrow("must be valid JSON");
});

test.each([
  "http://public.api.bsky.app/xrpc/app.bsky.actor.getProfile",
  "https://public.api.bsky.app.evil.test/xrpc/app.bsky.actor.getProfile",
  "https://user:password@public.api.bsky.app/xrpc/app.bsky.actor.getProfile",
  "https://public.api.bsky.app/xrpc/com.atproto.repo.createRecord",
  "https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts",
  "https://public.api.bsky.app/xrpc/app.bsky.feed.searchPostsV2",
  "https://127.0.0.1/xrpc/app.bsky.actor.getProfile",
  "https://public.api.bsky.app:444/xrpc/app.bsky.actor.getProfile",
  "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile#fragment",
  "file:///etc/passwd",
])("worker rejects unsafe target %s", (url) =>
  expect(publicReadTarget(url)).toBeUndefined()
);

test("worker authentication, operation allowlist and readiness never perform unauthorized network reads", async () => {
  const fetcher = mock(async () => response({ did: "did:plc:alice" }));
  const worker = createReadWorkerApp({
    fetch: fetcher,
    id: node.id,
    logger: logger(),
    token,
  });
  expect((await worker.app.handle(request(profile, "wrong"))).status).toBe(401);
  expect(
    (await worker.app.handle(request("https://localhost/private"))).status
  ).toBe(400);
  expect(
    (await worker.app.handle(new Request("https://worker.example/ready")))
      .status
  ).toBe(401);
  expect(fetcher).not.toHaveBeenCalled();
  const result = await worker.app.handle(request(profile));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ did: "did:plc:alice" });
  const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(new Headers(init.headers).has("authorization")).toBe(false);
  expect(init.redirect).toBe("error");
  worker.drain();
  expect((await worker.app.handle(request(profile))).status).toBe(503);
});

test("worker applies upstream host cooldown across callers while independent hosts keep serving", async () => {
  let now = 0;
  const fetcher = mock(async (url: string) =>
    url === profile
      ? Response.json(
          { error: "RateLimitExceeded" },
          { headers: { "retry-after": "45" }, status: 429 }
        )
      : response({ posts: [] })
  );
  const worker = createReadWorkerApp({
    fetch: fetcher,
    id: node.id,
    logger: logger(),
    now: () => now,
    token,
  });
  expect((await worker.app.handle(request(profile))).status).toBe(429);
  const paused = await worker.app.handle(request(profile));
  expect(paused.status).toBe(429);
  expect(paused.headers.get("retry-after")).toBe("45");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect((await worker.app.handle(request(search))).status).toBe(200);
  now = 46_000;
  await worker.app.handle(request(profile));
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test("one rate-limited generator leaves other AppView reads available in the worker and pool", async () => {
  const fetcher = mock(async (url: string) => {
    const target = url.startsWith(node.url)
      ? new URL(url).searchParams.get("url")
      : url;
    return response({}, target?.includes("app.bsky.feed.getFeed") ? 429 : 200);
  });
  const worker = createReadWorkerApp({
    fetch: fetcher,
    id: node.id,
    logger: logger(),
    token,
  });
  expect((await worker.app.handle(request(throttledFeed))).status).toBe(429);
  expect((await worker.app.handle(request(throttledFeed))).status).toBe(429);
  expect((await worker.app.handle(request(profile))).status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(2);

  const pool = createReadWorkerPool({
    fetch: fetcher,
    logger: logger(),
    nodes: [node],
  });
  expect((await pool.fetch(throttledFeed, {})).status).toBe(429);
  expect((await pool.fetch(profile, {})).status).toBe(200);
});

test.each(["pool", "worker"] as const)(
  "%s keeps a longer cooldown when a concurrent 429 carries a shorter delay",
  async (kind) => {
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const fetcher = mock(() => second.promise);
    fetcher.mockImplementationOnce(() => first.promise);
    const options = { fetch: fetcher, now: () => 0 };
    const reader =
      kind === "pool"
        ? createReadWorkerPool({ ...options, logger: logger(), nodes: [] })
        : createWorkerReader(options);
    const loadHead = reader.fetch(throttledFeed, {});
    const loadNext = reader.fetch(`${throttledFeed}&cursor=next`, {});
    first.resolve(
      Response.json({}, { headers: { "retry-after": "120" }, status: 429 })
    );
    await loadHead;
    second.resolve(
      Response.json({}, { headers: { "retry-after": "1" }, status: 429 })
    );
    const later = await loadNext;
    const paused = await reader.fetch(throttledFeed, {});
    expect(later.headers.get("retry-after")).toBe("120");
    expect(paused.status).toBe(429);
    expect(paused.headers.get("retry-after")).toBe("120");
    expect(fetcher).toHaveBeenCalledTimes(2);
  }
);

const generator = (id: number) => `${throttledFeed}-${id}`;

test.each(["coordinator", "worker"] as const)(
  "%s pauses the generator endpoint when several distinct generators throttle",
  async (kind) => {
    let now = 0;
    let throttling = true;
    const fetcher = mock(async (url: string) =>
      Response.json(
        {},
        {
          headers: { "retry-after": "1" },
          status:
            throttling && url.includes("app.bsky.feed.getFeed") ? 429 : 200,
        }
      )
    );
    const options = { fetch: fetcher, now: () => now };
    const reader =
      kind === "coordinator"
        ? createReadWorkerPool({ ...options, logger: logger(), nodes: [] })
        : createWorkerReader(options);
    const burst = await Promise.all(
      [1, 2, 3].map((id) => reader.fetch(generator(id), {}))
    );
    expect(burst.map((result) => result.status)).toEqual([429, 429, 429]);
    const blocked = await reader.fetch(generator(4), {});
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("30");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect((await reader.fetch(profile, {})).status).toBe(200);
    now = 30_000;
    throttling = false;
    expect((await reader.fetch(generator(4), {})).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(5);
  }
);

test("negotiated worker capacity errors preserve their retry delay through edge proxies", async () => {
  const worker = createReadWorkerApp({ id: node.id, logger: logger(), token });
  worker.drain();
  const negotiated = request(profile);
  negotiated.headers.set("x-asm-worker-envelope", "1");
  const result = await worker.app.handle(negotiated);
  expect(result.status).toBe(200);
  expect(result.headers.get("x-asm-upstream-status")).toBe("503");
  expect(result.headers.get("x-asm-worker-busy")).toBe("1");
  expect(result.headers.get("retry-after")).toBe("1");
  expect(await result.json()).toEqual({ error: "worker_busy" });
});

test("the pool respects short capacity retry delays instead of applying a long failure cooldown", async () => {
  let now = 0;
  const fetcher = mock(async () =>
    Response.json(
      { error: "busy" },
      { headers: { "retry-after": "1" }, status: 503 }
    )
  );
  const pool = createReadWorkerPool({
    fetch: fetcher,
    logger: logger(),
    nodes: [],
    now: () => now,
  });
  expect((await pool.fetch(profile, {})).headers.get("retry-after")).toBe("1");
  await pool.fetch(profile, {});
  expect(fetcher).toHaveBeenCalledTimes(1);
  now = 1001;
  await pool.fetch(profile, {});
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test("worker bounds concurrency and response bodies", async () => {
  let finish: ((value: Response) => void) | undefined;
  const worker = createReadWorkerApp({
    concurrency: 1,
    fetch: () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    id: node.id,
    logger: logger(),
    token,
  });
  const pending = worker.app.handle(request(profile));
  await Bun.sleep(5);
  expect((await worker.app.handle(request(profile))).status).toBe(503);
  finish?.(
    new Response("{}", {
      headers: { "content-length": String(3 * 1024 * 1024) },
    })
  );
  expect((await pending).status).toBe(502);
});

test("background hydration shares HTTP capacity, cooldowns and shutdown", async () => {
  const pending = Promise.withResolvers<Response>();
  const fetcher = mock(() => pending.promise);
  const worker = createReadWorkerApp({
    background: () => ({ permitted: true }),
    concurrency: 1,
    fetch: fetcher,
    id: node.id,
    logger: logger(),
    token,
  });
  const background = worker.fetch(profile, {});
  expect((await worker.app.handle(request(profile))).status).toBe(503);
  const ready = await worker.app.handle(
    new Request("https://worker.example/ready", {
      headers: { authorization: `Bearer ${token}` },
    })
  );
  expect(await ready.json()).toMatchObject({
    active: 1,
    ingestion: { permitted: true },
  });
  pending.resolve(
    Response.json({}, { headers: { "retry-after": "60" }, status: 429 })
  );
  expect((await background).status).toBe(429);
  expect((await worker.app.handle(request(profile))).status).toBe(429);
  expect(fetcher).toHaveBeenCalledTimes(1);
  worker.drain();
  expect((await worker.fetch(search, {})).status).toBe(503);
});

test("background transport rejects private operations and credentials", async () => {
  const fetcher = mock(() => Promise.resolve(response({})));
  const worker = createReadWorkerApp({
    fetch: fetcher,
    id: node.id,
    logger: logger(),
    token,
  });
  await Promise.all(
    [
      { method: "POST" },
      { body: "private" },
      { headers: { authorization: "Bearer private" } },
    ].map(async (init) => {
      expect((await worker.fetch(profile, init)).status).toBe(400);
    })
  );
  expect((await worker.fetch("https://localhost/private", {})).status).toBe(
    400
  );
  expect(fetcher).not.toHaveBeenCalled();
});

test("worker hydration retries endpoint 404s without treating them as empty posts or permission", async () => {
  let now = 0;
  const reader = createWorkerReader({
    fetch: async (url) => {
      if (url.includes("getProfile")) {
        return Response.json({ did: "did:plc:alice", handle: "alice.test" });
      }
      if (!now) {
        return new Response("Route unavailable", { status: 404 });
      }
      return url.includes("getPosts")
        ? Response.json({ posts: [] })
        : Response.json({ error: "RecordNotFound" }, { status: 400 });
    },
  });
  const client = new BlueskyClient({
    fetch: reader.fetch,
    maxRetries: 0,
    now: () => now,
  });
  const ids = ["at://did:plc:alice/app.bsky.feed.post/example"];
  try {
    await expect(client.getPosts(ids)).rejects.toMatchObject({
      code: "unavailable",
      retryAfterSeconds: 5,
    });
    await expect(
      client.allowsRecommendations("did:plc:alice")
    ).rejects.toMatchObject({
      code: "unavailable",
      retryAfterSeconds: 5,
    });
    now = 5001;
    expect(await client.getPosts(ids)).toEqual([]);
    expect(await client.allowsRecommendations("did:plc:alice")).toBeTrue();
  } finally {
    client.close();
    reader.drain();
  }
});

test("a remote batch 404 uses the remaining read budget for local failover", async () => {
  const fetcher = mock(async (url: string) =>
    url.startsWith(node.url)
      ? response({ error: "upstream_error" }, 404)
      : response({ posts: [] })
  );
  const pool = createReadWorkerPool({
    fetch: fetcher,
    logger: logger(),
    nodes: [node],
  });
  await pool.fetch(profile, {});
  const client = new BlueskyClient({ fetch: pool.fetch, maxRetries: 0 });
  try {
    expect(
      await client.getPosts(["at://did:plc:alice/app.bsky.feed.post/example"])
    ).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[1]?.[0]).toStartWith(node.url);
    expect(fetcher.mock.calls[2]?.[0]).toStartWith(
      "https://public.api.bsky.app/"
    );
  } finally {
    client.close();
  }
});

test("missing visibility declarations remain eligible without transport failure warnings", async () => {
  const logs = logger();
  const worker = createReadWorkerApp({
    fetch: (url) =>
      Promise.resolve(
        url.includes("app.bsky.actor.getProfile")
          ? Response.json({ did: "did:plc:alice", handle: "alice.test" })
          : Response.json({ error: "RecordNotFound" }, { status: 400 })
      ),
    id: node.id,
    logger: logs,
    token,
  });
  const client = new BlueskyClient({ fetch: worker.fetch, maxRetries: 0 });
  try {
    expect(await client.allowsRecommendations("did:plc:alice")).toBe(true);
    expect(logs.warn).not.toHaveBeenCalled();
    expect(logs.debug).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "success", status: 400 }),
      "Protocol upstream request completed"
    );
  } finally {
    client.close();
    worker.drain();
  }
});

test.each([
  {
    collection: "app.bsky.actor.profile",
    error: "RecordNotFound",
    status: 400,
  },
  {
    collection: "app.bsky.actor.contentVisibilityDeclaration",
    error: "InvalidRequest",
    status: 400,
  },
  {
    collection: "app.bsky.actor.contentVisibilityDeclaration",
    error: "RecordNotFound",
    status: 503,
  },
])(
  "unexpected record failures retain status in diagnostics: %j",
  async (failure) => {
    const diagnostics: ProtocolDiagnostic[] = [];
    const reader = createWorkerReader({
      fetch: () =>
        Promise.resolve(
          Response.json({ error: failure.error }, { status: failure.status })
        ),
      observe: (diagnostic) => diagnostics.push(diagnostic),
    });
    const url = `https://public.api.bsky.app/xrpc/com.atproto.repo.getRecord?${new URLSearchParams(
      {
        collection: failure.collection,
        repo: "did:plc:alice",
        rkey: "self",
      }
    )}`;
    expect((await reader.fetch(url, {})).status).toBe(failure.status);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "unavailable",
        outcome: "error",
        status: failure.status,
      }),
    ]);
    reader.drain();
  }
);

test("pool distributes unique reads between local and remote without forwarding upstream credentials", async () => {
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url, init) => {
      calls.push(url);
      const headers = new Headers(init.headers);
      if (url.startsWith(node.url)) {
        expect(headers.get("authorization")).toBe(`Bearer ${token}`);
        expect(new URL(url).searchParams.get("url")).toBe(profile);
      } else {
        expect(headers.has("authorization")).toBe(false);
        expect(headers.has("cookie")).toBe(false);
      }
      return response({ ok: true });
    },
    logger: logger(),
    nodes: [node],
  });
  await pool.fetch(profile, { headers: { cookie: "private=secret" } });
  await pool.fetch(profile, {});
  expect(calls[0]).toBe(profile);
  expect(calls[1]?.startsWith(node.url)).toBe(true);
});

test("a broken feed does not pause healthy feeds or post hydration on the same upstream", async () => {
  const broken =
    "https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:alice/app.bsky.feed.generator/broken";
  const healthy =
    "https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:alice/app.bsky.feed.generator/healthy";
  const posts =
    "https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=at://did:plc:alice/app.bsky.feed.post/example";
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      calls.push(url);
      return url === broken
        ? Response.json({ error: "UpstreamFailure" }, { status: 502 })
        : Response.json({ posts: [] });
    },
    logger: logger(),
    nodes: [],
    now: () => 0,
  });
  expect((await pool.fetch(broken, {})).status).toBe(502);
  expect((await pool.fetch(healthy, {})).status).toBe(200);
  expect((await pool.fetch(posts, {})).status).toBe(200);
  expect((await pool.fetch(broken, {})).status).toBe(503);
  expect(calls).toEqual([broken, healthy, posts]);
});

test("worker upstream failures survive edge error interception without poisoning unrelated reads", async () => {
  const upstream =
    "https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:alice/app.bsky.feed.generator/broken";
  const worker = createReadWorkerApp({
    fetch: async () =>
      Response.json({ error: "UpstreamFailure" }, { status: 502 }),
    id: node.id,
    logger: logger(),
    token,
  });
  const negotiated = request(upstream);
  negotiated.headers.set("x-asm-worker-envelope", "1");
  const envelope = await worker.app.handle(negotiated);
  expect(envelope.status).toBe(200);
  expect(envelope.headers.get("x-asm-upstream-status")).toBe("502");
  expect(await envelope.json()).toEqual({ error: "UpstreamFailure" });
  expect((await worker.app.handle(request(upstream))).status).toBe(502);
  const pool = createReadWorkerPool({
    fetch: async (url, init) =>
      url.startsWith(node.url)
        ? worker.app.handle(new Request(url, init))
        : Response.json({ error: "UpstreamFailure" }, { status: 502 }),
    logger: logger(),
    nodes: [node],
  });
  const result = await pool.fetch(upstream, {});
  expect(result.status).toBe(502);
  expect(await result.json()).toEqual({ error: "UpstreamFailure" });
  worker.drain();
});

test.each(["fr-CA,fr;q=0.9,en;q=0.5", undefined])(
  "local, remote and background reads preserve language %s through the header allowlist",
  async (language) => {
    const upstreamHeaders: Headers[] = [];
    const upstream = async (_url: string, init: RequestInit) => {
      upstreamHeaders.push(new Headers(init.headers));
      return response({ feed: [] });
    };
    const worker = createReadWorkerApp({
      fetch: upstream,
      id: node.id,
      logger: logger(),
      token,
    });
    const pool = createReadWorkerPool({
      fetch: (url, init) =>
        url.startsWith(node.url)
          ? worker.app.handle(new Request(url, init))
          : upstream(url, init),
      logger: logger(),
      nodes: [node],
    });
    const headers = new Headers({
      cookie: "private=secret",
      "x-private-header": "secret",
    });
    if (language) {
      headers.set("accept-language", language);
    }
    const feed =
      "https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:alice/app.bsky.feed.generator/example";
    expect((await pool.fetch(feed, { headers })).status).toBe(200);
    expect((await pool.fetch(feed, { headers })).status).toBe(200);
    expect((await worker.fetch(feed, { headers })).status).toBe(200);
    expect(upstreamHeaders).toHaveLength(3);
    for (const forwarded of upstreamHeaders) {
      expect(Object.fromEntries(forwarded)).toEqual({
        accept: "application/json",
        ...(language ? { "accept-language": language } : {}),
      });
    }
  }
);

test("one IP's 429 does not cool down healthy nodes or a different upstream host", async () => {
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      calls.push(url);
      return url === profile
        ? Response.json({}, { headers: { "retry-after": "60" }, status: 429 })
        : response({ ok: true });
    },
    logger: logger(),
    nodes: [node],
    now: () => 0,
  });
  expect((await pool.fetch(profile, {})).status).toBe(200);
  expect((await pool.fetch(profile, {})).status).toBe(200);
  expect(calls.filter((url) => url === profile)).toHaveLength(1);
  expect((await pool.fetch(search, {})).status).toBe(200);
  expect(calls).toContain(search);
});

test.each(["offline", "old-image", "malformed", "oversized", "timeout"])(
  "pool falls back locally for a %s remote node and avoids it during cooldown",
  async (failure) => {
    const calls: string[] = [];
    const pool = createReadWorkerPool({
      fetch: async (url) => {
        calls.push(url);
        if (!url.startsWith(node.url)) {
          return response({ local: true });
        }
        if (failure === "offline") {
          throw new TypeError("offline");
        }
        if (failure === "old-image") {
          return Response.json({ wrong: true });
        }
        if (failure === "oversized") {
          return new Response("{}", {
            headers: { "content-length": "3000000", "x-asm-read-worker": "1" },
          });
        }
        if (failure === "timeout") {
          return new Promise<Response>(() => {});
        }
        return new Response("invalid json", {
          headers: { "x-asm-read-worker": "1" },
        });
      },
      logger: logger(),
      nodes: [node],
      timeoutMs: 20,
    });
    await pool.fetch(profile, {});
    expect(await (await pool.fetch(profile, {})).json()).toEqual({
      local: true,
    });
    await pool.fetch(profile, {});
    expect(calls.filter((url) => url.startsWith(node.url))).toHaveLength(1);
  }
);

test("pool honors caller cancellation without retrying another node", async () => {
  const abort = new AbortController();
  const fetcher = mock(async () => {
    abort.abort();
    throw new TypeError("cancelled");
  });
  const pool = createReadWorkerPool({
    fetch: fetcher,
    logger: logger(),
    nodes: [node],
  });
  await expect(pool.fetch(profile, { signal: abort.signal })).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("removing every remote node leaves successful local reads and validation intact", async () => {
  const fetcher = mock(async (_url: string) =>
    response({
      did: "did:plc:alice",
      followersCount: 3,
      followsCount: 1,
      handle: "alice.bsky.social",
      postsCount: 2,
    })
  );
  const pool = createReadWorkerPool({
    fetch: fetcher,
    logger: logger(),
    nodes: [],
  });
  const client = new BlueskyClient({ fetch: pool.fetch, maxRetries: 0 });
  expect((await client.getProfile("did:plc:alice")).handle).toBe(
    "alice.bsky.social"
  );
  expect(
    new URL(
      fetcher.mock.calls[0]?.[0] ?? "https://missing.example"
    ).searchParams.get("actor")
  ).toBe("did:plc:alice");
  client.close();
});

const publicFeed = (name: string) =>
  `https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:test/app.bsky.feed.generator/${name}`;

test("a failed worker operation cools down across distinct feeds while another operation remains available", async () => {
  const remote: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      if (url.startsWith(node.url)) {
        const upstream = new URL(url).searchParams.get("url") ?? "";
        remote.push(upstream);
        if (upstream.includes("getFeed?")) {
          throw new TypeError("worker transport unavailable");
        }
      }
      return response({ feed: [] });
    },
    logger: logger(),
    nodes: [node],
    now: () => 0,
  });
  await pool.fetch(profile, {});
  expect((await pool.fetch(publicFeed("first"), {})).status).toBe(200);
  expect((await pool.fetch(publicFeed("second"), {})).status).toBe(200);
  await pool.fetch(profile, {});
  await pool.fetch(profile, {});
  expect(remote.filter((url) => url.includes("getFeed?"))).toHaveLength(1);
  expect(remote.some((url) => url.includes("getProfile?"))).toBe(true);
});

test("three remote transport failures pause every operation on that origin until cooldown expires", async () => {
  let now = 0;
  const remote: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      if (url.startsWith(node.url)) {
        remote.push(new URL(url).searchParams.get("url") ?? "");
        throw new TypeError("worker offline");
      }
      return response({ ok: true });
    },
    logger: logger(),
    nodes: [node],
    now: () => now,
  });
  await pool.fetch(profile, {});
  const root = "https://public.api.bsky.app/xrpc/";
  await pool.fetch(profile, {});
  await pool.fetch(
    `${root}app.bsky.feed.getPosts?uris=at://did:plc:test/app.bsky.feed.post/one`,
    {}
  );
  await pool.fetch(publicFeed("first"), {});
  expect(remote).toHaveLength(3);
  const authorFeed = `${root}app.bsky.feed.getAuthorFeed?actor=did:plc:alice`;
  await pool.fetch(authorFeed, {});
  expect(remote).toHaveLength(3);
  now = 30_001;
  await pool.fetch(authorFeed, {});
  expect(remote).toHaveLength(4);
});

test("repeated operation failures back off despite healthy peers and allow only one recovery probe", async () => {
  let now = 0;
  const remote: string[] = [];
  let pending: ReturnType<typeof Promise.withResolvers<Response>> | undefined;
  let healthy = false;
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      if (url.startsWith(node.url)) {
        const upstream = new URL(url).searchParams.get("url") ?? "";
        remote.push(upstream);
        if (upstream.includes("getFeed?")) {
          if (pending) {
            return pending.promise;
          }
          if (!healthy) {
            throw new TypeError("slow feed operation");
          }
        }
      }
      return response({ ok: true });
    },
    logger: logger(),
    nodes: [node],
    now: () => now,
  });
  const feedCalls = () =>
    remote.filter((url) => url.includes("getFeed?")).length;
  await pool.fetch(profile, {});
  await pool.fetch(publicFeed("first"), {});
  expect(feedCalls()).toBe(1);
  now = 10_001;
  await pool.fetch(profile, {});
  await pool.fetch(publicFeed("second"), {});
  await pool.fetch(publicFeed("second-peer"), {});
  expect(feedCalls()).toBe(2);
  expect(
    pool.status().find((entry) => entry.id === node.id)?.cooldowns[
      "https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed"
    ]
  ).toBe(30_001);
  now = 20_002;
  await pool.fetch(publicFeed("third"), {});
  expect(feedCalls()).toBe(2);
  now = 30_002;
  pending = Promise.withResolvers<Response>();
  await pool.fetch(profile, {});
  const recovery = Promise.all([
    pool.fetch(publicFeed("recover"), {}),
    pool.fetch(publicFeed("recover-peer"), {}),
  ]);
  await Bun.sleep(1);
  await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      pool.fetch(publicFeed(`burst-${index}`), {})
    )
  );
  expect(feedCalls()).toBe(3);
  pending.resolve(response({ ok: true }));
  await recovery;
  pending = undefined;
  healthy = true;
  await pool.fetch(publicFeed("healthy"), {});
  await pool.fetch(publicFeed("healthy-2"), {});
  expect(feedCalls()).toBeGreaterThan(3);
});

test("a hanging remote-first attempt reserves enough of the caller deadline for local fallback", async () => {
  let primed = false;
  const order: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url, init) => {
      if (url.startsWith(node.url)) {
        order.push("remote");
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(init.signal?.reason),
            { once: true }
          );
        });
      }
      if (!primed) {
        primed = true;
        return response({ primed: true });
      }
      order.push("local");
      await Bun.sleep(900);
      return response({ fallback: true });
    },
    localReserveMs: 1300,
    logger: logger(),
    nodes: [node],
    requestTimeoutMs: 2500,
    timeoutMs: 1800,
  });
  await pool.fetch(profile, {});
  const result = await pool.fetch(publicFeed("reserved"), {
    signal: AbortSignal.timeout(2500),
  });
  expect(await result.json()).toEqual({ fallback: true });
  expect(order).toEqual(["remote", "local"]);
});

test("a remote fallback retains its configured timeout when local capacity rejects immediately", async () => {
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      if (url.startsWith(node.url)) {
        await Bun.sleep(1400);
        return response({ remote: true });
      }
      return response({ error: "RateLimited" }, 429);
    },
    localReserveMs: 1300,
    logger: logger(),
    nodes: [node],
    requestTimeoutMs: 2500,
    timeoutMs: 1800,
  });
  const result = await pool.fetch(profile, {
    signal: AbortSignal.timeout(2500),
  });
  expect(await result.json()).toEqual({ remote: true });
});

test("a remote-first failure uses reserved local capacity before a second remote node", async () => {
  const order: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      order.push(url);
      if (url.startsWith(node.url)) {
        throw new TypeError("offline");
      }
      return response({ ok: true });
    },
    logger: logger(),
    nodes: [node, { ...node, id: "other", url: "https://other.example" }],
  });
  await pool.fetch(profile, {});
  await pool.fetch(publicFeed("fallback"), {});
  expect(order).toHaveLength(3);
  expect(order[1]?.startsWith(node.url)).toBe(true);
  expect(order[2]).toBe(publicFeed("fallback"));
});

test("video-filtered search is worker-eligible and denied cursors cannot pause fresh video windows", async () => {
  const searchVideo =
    "https://api.bsky.app/xrpc/app.bsky.feed.searchPostsV2?query=anime&hasVideo=true";
  expect(publicReadTarget(searchVideo)?.hostname).toBe("api.bsky.app");
  const pool = createReadWorkerPool({
    fetch: async (url) =>
      new URL(url).searchParams.has("cursor")
        ? new Response("Forbidden", { status: 403 })
        : Response.json({ posts: [] }),
    logger: logger(),
    nodes: [],
  });
  for (let i = 0; i < 3; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- establish multiple cursor denials before verifying the window remains available.
    const denied = await pool.fetch(`${searchVideo}&cursor=denied-${i}`, {});
    expect(denied.status).toBe(403);
  }
  const window = await pool.fetch(
    `${searchVideo}&since=2026-10-23T00:00:00Z`,
    {}
  );
  expect(window.status).toBe(200);
  expect(
    pool
      .status()
      .every((entry) =>
        Object.keys(entry.cooldowns).every(
          (key) => !key.includes("searchPostsV2")
        )
      )
  ).toBe(true);
});

test("denied public worker reads are restrictions rather than outage diagnostics", async () => {
  const diagnostics: ProtocolDiagnostic[] = [];
  const reader = createWorkerReader({
    fetch: async () => Response.json({ error: "Forbidden" }, { status: 403 }),
    observe: (diagnostic) => {
      diagnostics.push(diagnostic);
    },
  });
  expect((await reader.fetch(search, {})).status).toBe(403);
  expect(diagnostics).toMatchObject([
    { code: "restricted", outcome: "error", status: 403 },
  ]);
});

test.each([400, 404])(
  "a rejected profile retains its %i response and is classified as invalid input",
  async (status) => {
    const diagnostics: ProtocolDiagnostic[] = [];
    const reader = createWorkerReader({
      fetch: async () =>
        Response.json({ error: "ProfileNotFound" }, { status }),
      observe: (diagnostic) => diagnostics.push(diagnostic),
    });
    const result = await reader.fetch(profile, {});
    expect(result.status).toBe(status);
    expect(await result.json()).toEqual({ error: "ProfileNotFound" });
    expect(diagnostics).toMatchObject([
      { code: "invalid_input", outcome: "error", status },
    ]);
  }
);

test.each(["timeout", "upstream_503"])(
  "a profile %s cools down the failed actor while allowing a different actor",
  async (failure) => {
    const healthy = profile.replace("alice", "bob");
    const fetcher = mock(async (url: string, init: RequestInit) => {
      if (url !== profile) {
        return response({ ok: true });
      }
      if (failure === "timeout") {
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(init.signal?.reason),
            {
              once: true,
            }
          );
        });
      }
      return response({ error: "UpstreamUnavailable" }, 503);
    });
    const pool = createReadWorkerPool({
      fetch: fetcher,
      logger: logger(),
      nodes: [],
      requestTimeoutMs: 20,
    });
    expect((await pool.fetch(profile, {})).status).toBe(503);
    expect((await pool.fetch(healthy, {})).status).toBe(200);
    expect((await pool.fetch(profile, {})).status).toBe(503);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([profile, healthy]);
  }
);

test("a timed out generator retains its own backoff while independent remote feeds stay available", async () => {
  const remote: string[] = [];
  const slow = publicFeed("slow");
  const pool = createReadWorkerPool({
    fetch: async (url, init) => {
      if (url.startsWith(node.url)) {
        const upstream = new URL(url).searchParams.get("url") ?? "";
        remote.push(upstream);
        if (upstream === slow) {
          return new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener(
              "abort",
              () => reject(init.signal?.reason),
              { once: true }
            );
          });
        }
      }
      return response({ ok: true });
    },
    logger: logger(),
    nodes: [node],
    timeoutMs: 10,
  });
  await pool.fetch(profile, {});
  expect((await pool.fetch(slow, {})).status).toBe(200);
  expect((await pool.fetch(publicFeed("healthy-peer"), {})).status).toBe(200);
  await pool.fetch(slow, {});
  await pool.fetch(slow, {});
  expect(remote.filter((url) => url === slow)).toHaveLength(1);
  expect(remote).toContain(publicFeed("healthy-peer"));
});

test("the production read budget permits a healthy remote beyond the old fallback cutoff", async () => {
  const reads: string[] = [];
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      reads.push(url);
      if (url.startsWith(node.url)) {
        await Bun.sleep(1400);
      }
      return response({ ok: true });
    },
    localReserveMs: 1300,
    logger: logger(),
    nodes: [node],
    requestTimeoutMs: 3500,
    timeoutMs: 1800,
  });
  await pool.fetch(profile, {});
  reads.length = 0;
  expect(
    (
      await pool.fetch(publicFeed("cold"), {
        signal: AbortSignal.timeout(3500),
      })
    ).status
  ).toBe(200);
  expect(reads).toHaveLength(1);
  expect(reads[0]).toStartWith(node.url);
});

test("a successful fallback keeps attempt diagnostics without emitting an outage warning", async () => {
  const logs = logger();
  const pool = createReadWorkerPool({
    fetch: async (url) => {
      if (url.startsWith(node.url)) {
        throw new TypeError("offline");
      }
      return response({ ok: true });
    },
    logger: logs,
    nodes: [node],
  });
  await pool.fetch(profile, {});
  expect((await pool.fetch(publicFeed("recovered"), {})).status).toBe(200);
  expect(logs.warn).not.toHaveBeenCalled();
  expect(logs.debug).toHaveBeenCalledWith(
    expect.objectContaining({ event: "worker.unavailable", recovered: true }),
    "Protocol read worker unavailable; trying available capacity"
  );
});

test("failed fallback capacity retains warning diagnostics for real degradation", async () => {
  const logs = logger();
  const pool = createReadWorkerPool({
    fetch: async () => {
      throw new TypeError("offline");
    },
    logger: logs,
    nodes: [node],
  });
  expect((await pool.fetch(profile, {})).status).toBe(503);
  expect(logs.warn).toHaveBeenCalledTimes(2);
  expect(logs.warn.mock.calls[0]?.[0]).toMatchObject({
    event: "worker.unavailable",
    recovered: false,
  });
});

test("worker saturation defers hydration without opening the upstream circuit", async () => {
  const gate = Promise.withResolvers<Response>();
  const reader = createWorkerReader({
    concurrency: 1,
    fetch: (url) =>
      url === profile
        ? gate.promise
        : Promise.resolve(Response.json({ posts: [] })),
  });
  const pending = reader.fetch(profile, {});
  let now = 0;
  const pool = createReadWorkerPool({
    fetch: reader.fetch,
    logger: logger(),
    nodes: [],
    now: () => now,
  });
  const client = new BlueskyClient({ fetch: pool.fetch, maxRetries: 0 });
  for (let index = 0; index < 6; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- test the circuit across sequential requests.
    await expect(
      client.getPosts([`at://did:plc:alice/app.bsky.feed.post/${index}`])
    ).rejects.toMatchObject({ code: "capacity" });
  }
  gate.resolve(Response.json({ posts: [] }));
  await pending;
  now = 1001;
  expect(
    await client.getPosts(["at://did:plc:alice/app.bsky.feed.post/0"])
  ).toEqual([]);
});
test("a missing thread remains a typed 400 without counting as an outage", async () => {
  const observe = mock();
  const reader = createWorkerReader({
    fetch: async () => Response.json({ error: "NotFound" }, { status: 400 }),
    observe,
  });
  const result = await reader.fetch(
    "https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=at://did:plc:alice/app.bsky.feed.post/a",
    {}
  );
  expect(result.status).toBe(400);
  expect(observe).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: "success" })
  );
});

test("repeated generator failures back off across cursors and success resets the delay", async () => {
  let time = 0;
  let status = 502;
  const pool = createReadWorkerPool({
    fetch: async () => Response.json({}, { status }),
    logger: logger(),
    nodes: [],
    now: () => time,
  });
  const read = async () =>
    (await pool.fetch(`${generator(5)}&cursor=${time}`, {})).headers.get(
      "retry-after"
    );
  expect(await read()).toBe("10");
  time = 10_000;
  expect(await read()).toBe("20");
  time = 30_000;
  status = 200;
  expect(await read()).toBeNull();
  status = 502;
  expect(await read()).toBe("10");
});

test("slower capacity is skipped until its active reads finish", async () => {
  const first = Promise.withResolvers<Response>();
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    fetch: (url) => {
      calls.push(url);
      return calls.length === 1 ? first.promise : Promise.resolve(response({}));
    },
    logger: logger(),
    nodes: [node],
  });
  const pending = pool.fetch(profile, {});
  await pool.fetch(search, {});
  await pool.fetch(generator(1), {});
  first.resolve(response({}));
  await pending;
  expect(calls.map((url) => new URL(url).hostname)).toEqual([
    "public.api.bsky.app",
    "worker.example",
    "worker.example",
  ]);
});

test("Mastodon readers accept only bounded public operations on approved instances", () => {
  const base = "https://mastodon.social/api/v1";
  for (const path of [
    "trends/statuses?limit=40&offset=80",
    "trends/tags?limit=10",
    "timelines/tag/software?local=true&limit=20&since_id=42",
    "statuses/42",
    "statuses/42/context",
    "statuses?id%5B%5D=42&id%5B%5D=43",
    "accounts/lookup?acct=artist",
    "accounts/123/statuses?limit=20&exclude_reblogs=true&max_id=99",
  ]) {
    expect(publicReadTarget(`${base}/${path}`)?.href).toBe(`${base}/${path}`);
  }
  for (const path of [
    "trends/statuses?limit=999",
    "statuses/42?access_token=bad",
    "statuses?id%5B%5D=42&viewer=bad",
    "statuses?id%5B%5D=42&id%5B%5D=42",
    "statuses?id%5B%5D=private",
    `statuses?${new URLSearchParams(Array.from({ length: 21 }, (_, i) => ["id[]", String(i)]))}`,
    "statuses/42/boost",
    "statuses/42/../43",
    "timelines/tag/%2Fprivate?local=true&limit=20",
    "timelines/tag/%FF?local=true&limit=20",
    "accounts/lookup?acct=artist&acct=other",
    "accounts/lookup?acct=artist@remote.test",
    "accounts/verify_credentials",
    "timelines/home",
  ]) {
    expect(publicReadTarget(`${base}/${path}`)).toBeUndefined();
  }
  for (const host of [
    "localhost",
    "127.0.0.1",
    "169.254.169.254",
    "mastodon.social.evil.test",
    "mastodon.social@evil.test",
  ]) {
    expect(
      publicReadTarget(`https://${host}/api/v1/statuses/42`)
    ).toBeUndefined();
  }
});

test("Bluesky warmups cannot consume the local Mastodon budget and discovery leaves room for detail", async () => {
  const gate = Promise.withResolvers<undefined>();
  const pool = createReadWorkerPool({
    nodes: [],
    logger: logger(),
    fetch: async () => {
      await gate.promise;
      return response([]);
    },
  });
  const trends = "https://mastodon.social/api/v1/trends/tags?limit=10";
  const detail = "https://mastodon.online/api/v1/statuses/42";
  const primary = Array.from({ length: 12 }, () => pool.fetch(profile, {}));
  const discovery = Array.from({ length: 7 }, () => pool.fetch(trends, {}));
  const interactive = Array.from({ length: 3 }, () => pool.fetch(detail, {}));
  gate.resolve(undefined);
  const results = await Promise.all([...primary, ...discovery, ...interactive]);
  expect(results.map((reply) => reply.status)).toEqual([
    ...Array.from({ length: 12 }, () => 200),
    200,
    200,
    200,
    200,
    200,
    200,
    503,
    200,
    200,
    503,
  ]);
  expect((await pool.fetch(trends, {})).ok).toBe(true);
});

test("the rollback switch blocks queued worker and direct reads before DNS without stopping AT", async () => {
  const target = "https://mastodon.social/api/v1/statuses/42";
  const previous = process.env.ASM_MASTODON_READS;
  const transport = mock(async () => response([]));
  const resolver = mock(async () => []);
  const pool = createReadWorkerPool({
    nodes: [node],
    logger: logger(),
    fetch: transport,
  });
  const reader = createWorkerReader({ fetch: transport });
  try {
    process.env.ASM_MASTODON_READS = "0";
    expect(publicReadTarget(target)).toBeUndefined();
    expect(
      publicReadTarget(
        "https://mastodon.social/api/v1/timelines/tag/anime?local=true&limit=40"
      )
    ).toBeUndefined();
    await expect(pool.fetch(target, {})).rejects.toThrow(
      "Only unauthenticated public reads"
    );
    expect((await reader.fetch(target, {})).status).toBe(400);
    await expect(fetchMastodon(target, {}, resolver)).rejects.toThrow(
      "Unsupported Mastodon operation"
    );
    expect(resolver).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect((await pool.fetch(profile, {})).ok).toBe(true);
    expect((await reader.fetch(profile, {})).ok).toBe(true);
    delete process.env.ASM_MASTODON_READS;
    expect((await reader.fetch(target, {})).ok).toBe(true);
  } finally {
    if (previous === undefined) {
      delete process.env.ASM_MASTODON_READS;
    } else {
      process.env.ASM_MASTODON_READS = previous;
    }
  }
});

test("one Mastodon throttle covers both pool nodes without throttling another instance or Bluesky", async () => {
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    nodes: [node],
    logger: logger(),
    fetch: async (raw, init) => {
      const url = new URL(raw).searchParams.get("url") ?? raw;
      calls.push(url);
      expect(init.redirect).toBe("error");
      if (url.includes("mastodon.social")) {
        return Response.json(
          {},
          {
            status: 429,
            headers: { "retry-after": "300", "x-asm-read-worker": "1" },
          }
        );
      }
      return response([]);
    },
  });
  const throttled = await pool.fetch(
    "https://mastodon.social/api/v1/trends/tags?limit=10",
    {}
  );
  expect(throttled.status).toBe(429);
  expect(throttled.headers.get("retry-after")).toBe("300");
  expect(
    (await pool.fetch("https://mastodon.social/api/v1/statuses/42", {})).status
  ).toBe(429);
  expect(calls).toHaveLength(1);
  expect(
    (await pool.fetch("https://mastodon.online/api/v1/statuses/42", {})).ok
  ).toBe(true);
  expect((await pool.fetch(profile, {})).ok).toBe(true);
});

test("mixed or non-public DNS answers cannot reach a socket", async () => {
  const origin = "https://mastodon.social/api/v1/trends/tags?limit=10";
  await Promise.all(
    [
      "127.0.0.1",
      "10.1.1.1",
      "169.254.169.254",
      "::1",
      "fc00::1",
      "::ffff:127.0.0.1",
    ].map(async (address) => {
      await expect(
        fetchMastodon(origin, {}, async () => [
          { address: "1.1.1.1", family: 4 },
          { address, family: address.includes(":") ? 6 : 4 },
        ])
      ).rejects.toThrow("destination unavailable");
    })
  );
});

test("authenticated Mastodon envelopes strip viewer headers and keep the worker credential local", async () => {
  const target = "https://mastodon.social/api/v1/statuses/42/context";
  const reads: RequestInit[] = [];
  const worker = createReadWorkerApp({
    token,
    id: node.id,
    logger: logger(),
    fetch: async (url, init) => {
      expect(url).toBe(target);
      reads.push(init);
      return Response.json({ descendants: [] });
    },
  });
  const unauthorized = await worker.app.handle(request(target, "invalid"));
  expect(unauthorized.status).toBe(401);
  const accepted = request(target);
  accepted.headers.set("cookie", "test=private");
  accepted.headers.set("accept-language", "private");
  expect((await worker.app.handle(accepted)).status).toBe(200);
  expect(reads).toHaveLength(1);
  expect(Object.fromEntries(new Headers(reads[0]?.headers))).toEqual({
    accept: "application/json",
  });
  expect(reads[0]?.redirect).toBe("error");
});

const fullSubject =
  "https://mastodon.social/api/v1/timelines/tag/anime?local=true&limit=40";
const legacySubject = fullSubject.replace("limit=40", "limit=20");

test("only canonical public subject timelines on the approved seed have deeper pages", () => {
  const subjects = ["anime", "art", "manga", "music"];
  approvePublicSubjects("mastodon.social", subjects, subjects);
  expect(publicReadTarget(fullSubject)?.href).toBe(fullSubject);
  for (const url of [
    fullSubject.replace("mastodon.social", "mastodon.online"),
    fullSubject.replace("anime", "unknown"),
    fullSubject.replace("local=true", "local=false"),
    fullSubject.replace("limit=40", "limit=41"),
    fullSubject.replace("anime", "%61nime"),
    fullSubject.replace("https://", "https://viewer@"),
    `${fullSubject}&since_id=1`,
    `${fullSubject}&limit=40`,
    `${fullSubject}&access_token=secret`,
  ]) {
    expect(publicReadTarget(url)).toBeUndefined();
  }
});

test("new schedulers send legacy tag URLs and only upgraded readers expand the private hint", async () => {
  const subjects = ["anime", "art", "manga", "music"];
  approvePublicSubjects("mastodon.social", subjects, subjects);
  const upstream: string[] = [];
  const worker = createReadWorkerApp({
    token,
    id: node.id,
    logger: logger(),
    fetch: async (raw, init) => {
      upstream.push(raw);
      expect(Object.fromEntries(new Headers(init.headers))).toEqual({
        accept: "application/json",
      });
      return Response.json([]);
    },
  });
  const remote: string[] = [];
  const pool = createReadWorkerPool({
    nodes: [node],
    logger: logger(),
    fetch: async (raw, init) => {
      if (!raw.startsWith(node.url)) {
        return response([]);
      }
      const target = new URL(raw).searchParams.get("url") ?? "";
      remote.push(target);
      const envelope = new Request(raw, init);
      expect(envelope.headers.get("x-asm-mastodon-depth")).toBe("40");
      if (remote.length === 1) {
        // Simulate the old worker stripping an unknown envelope header.
        envelope.headers.delete("x-asm-mastodon-depth");
      }
      return worker.app.handle(envelope);
    },
  });
  for (const target of [profile, fullSubject, profile, fullSubject]) {
    // oxlint-disable-next-line no-await-in-loop -- exercise round-robin dispatch in order
    expect((await pool.fetch(target, {})).ok).toBe(true);
  }
  expect(remote).toEqual([legacySubject, legacySubject]);
  expect(upstream).toEqual([legacySubject, fullSubject]);
  const ordinary = request(legacySubject);
  ordinary.headers.set("x-asm-mastodon-depth", "999");
  await worker.app.handle(ordinary);
  const cursor = request(`${legacySubject}&since_id=1`);
  cursor.headers.set("x-asm-mastodon-depth", "40");
  await worker.app.handle(cursor);
  expect(upstream.slice(2)).toEqual([
    legacySubject,
    `${legacySubject}&since_id=1`,
  ]);
});

test("one timed-out scheduled subject leaves unrelated tags available but throttling pauses the whole seed", async () => {
  const subjects = ["anime", "art", "manga", "music"];
  approvePublicSubjects("mastodon.social", subjects, subjects);
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    nodes: [],
    logger: logger(),
    fetch: async (raw) => {
      calls.push(raw);
      if (raw === fullSubject) {
        return Response.json([], { status: 504 });
      }
      return Response.json([], { status: raw.includes("manga") ? 429 : 200 });
    },
  });
  expect((await pool.fetch(fullSubject, {})).status).toBe(504);
  await pool.fetch(legacySubject, {});
  expect(calls).toHaveLength(1);
  expect((await pool.fetch(fullSubject.replace("anime", "art"), {})).ok).toBe(
    true
  );
  expect(
    (await pool.fetch(fullSubject.replace("anime", "manga"), {})).status
  ).toBe(429);
  expect(
    (await pool.fetch(fullSubject.replace("anime", "music"), {})).status
  ).toBe(429);
  expect(calls).toHaveLength(3);
});

test("depth grants bind the topic to a specific seed and cannot expand peer reads", () => {
  const name = crypto.randomUUID().replaceAll("-", "");
  const page = fullSubject.replace("anime", name);
  const second = page.replace("mastodon.social", "mastodon.online");
  const peer = page.replace("mastodon.social", "external.example.org");
  approvePublicSubjects("mastodon.online", [name], [name]);
  approvePublicSubjects("external.example.org", [name], [name]);
  expect(publicReadTarget(second)?.href).toBe(second);
  expect(publicReadTarget(page)).toBeUndefined();
  expect(publicReadTarget(peer)).toBeUndefined();
  approvePublicSubjects("mastodon.online", [name]);
  expect(publicReadTarget(second)).toBeUndefined();
});

test("repeated slow scheduled subjects pause only that seed's tag route and recover after cooldown", async () => {
  const subjects = Array.from({ length: 5 }, () =>
    crypto.randomUUID().replaceAll("-", "")
  );
  approvePublicSubjects("mastodon.social", subjects, subjects);
  let now = Date.now();
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    nodes: [],
    logger: logger(),
    now: () => now,
    fetch: async (raw) => {
      calls.push(raw);
      return Response.json([], { status: calls.length <= 3 ? 504 : 200 });
    },
  });
  const tags = subjects.map((tag) => fullSubject.replace("anime", tag));
  for (const tag of tags.slice(0, 3)) {
    // oxlint-disable-next-line no-await-in-loop -- Each failure must precede the next admission.
    expect((await pool.fetch(tag, {})).status).toBe(504);
  }
  expect((await pool.fetch(tags[3] ?? fullSubject, {})).status).toBe(503);
  expect(calls).toHaveLength(3);
  expect(
    (await pool.fetch("https://mastodon.social/api/v1/statuses/42", {})).ok
  ).toBe(true);
  now += 11_000;
  expect((await pool.fetch(tags[4] ?? fullSubject, {})).ok).toBe(true);
  expect(calls).toHaveLength(5);
});

test("mixed sampling failures pause one route, keep detail reads live and allow one recovery probe", async () => {
  const names = Array.from({ length: 5 }, () =>
    crypto.randomUUID().replaceAll("-", "")
  );
  approvePublicSubjects("mastodon.social", names, names);
  const tags = names.map((tag) => fullSubject.replace("anime", tag));
  let now = Date.now();
  let calls = 0;
  const probe = Promise.withResolvers<Response>();
  const pool = createReadWorkerPool({
    nodes: [],
    logger: logger(),
    now: () => now,
    fetch: async () => {
      calls += 1;
      if (calls === 6) {
        return probe.promise;
      }
      return Response.json([], { status: calls <= 3 ? 504 : 200 });
    },
  });
  const api = "https://mastodon.social/api/v1";
  expect((await pool.fetch(tags[0] ?? fullSubject, {})).status).toBe(504);
  expect((await pool.fetch(`${api}/trends/tags?limit=10`, {})).status).toBe(
    504
  );
  expect((await pool.fetch(tags[1] ?? fullSubject, {})).status).toBe(504);
  expect((await pool.fetch(tags[2] ?? fullSubject, {})).status).toBe(503);
  expect((await pool.fetch(`${api}/statuses/42`, {})).ok).toBe(true);
  expect(
    (
      await pool.fetch(
        "https://mastodon.online/api/v1/trends/tags?limit=10",
        {}
      )
    ).ok
  ).toBe(true);
  expect(calls).toBe(5);
  now += 11_000;
  const recovering = pool.fetch(tags[2] ?? fullSubject, {});
  expect((await pool.fetch(tags[3] ?? fullSubject, {})).status).toBe(503);
  probe.resolve(Response.json([]));
  expect((await recovering).ok).toBe(true);
  expect((await pool.fetch(tags[4] ?? fullSubject, {})).ok).toBe(true);
  expect(calls).toBe(7);
});

test("a slow successful batch yields to spare capacity without penalizing profiles or starving recovery", async () => {
  let now = Date.now();
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    nodes: [node],
    logger: logger(),
    now: () => now,
    fetch: async (raw) => {
      const remote = raw.startsWith(node.url);
      calls.push(remote ? "remote" : "local");
      now += remote ? 100 : 2000;
      return response([]);
    },
  });
  const batch = "https://mastodon.social/api/v1/statuses?id%5B%5D=42";
  await pool.fetch(batch, {});
  await pool.fetch(batch, {});
  await pool.fetch(batch, {});
  await pool.fetch("https://mastodon.social/api/v1/statuses/42", {});
  expect(calls).toEqual(["local", "remote", "remote", "local"]);
  now += 120_001;
  await pool.fetch(batch, {});
  await pool.fetch(batch, {});
  expect(calls.slice(-2)).toEqual(["remote", "local"]);
});

test("only inventory can recover a failed deep read at standard depth within the phase budget", async () => {
  approvePublicSubjects("mastodon.social", ["anime"], ["anime"]);
  let now = 0;
  const calls: string[] = [];
  const pool = createReadWorkerPool({
    nodes: [node],
    logger: logger(),
    now: () => now,
    timeoutMs: 1800,
    requestTimeoutMs: 3500,
    fetch: async (raw) => {
      calls.push(raw);
      if (raw.startsWith(node.url)) {
        now += 1800;
        return response([], 504);
      }
      return response([]);
    },
  });
  await pool.fetch(profile, {});
  const result = await pool.fetchInventory(fullSubject, {});
  expect(result.ok).toBe(true);
  expect(calls).toHaveLength(3);
  expect(calls.at(-1)).toBe(legacySubject);
  const cancelled = AbortSignal.abort();
  await expect(
    pool.fetchInventory(fullSubject, { signal: cancelled })
  ).rejects.toThrow();
  expect(calls).toHaveLength(3);
});
