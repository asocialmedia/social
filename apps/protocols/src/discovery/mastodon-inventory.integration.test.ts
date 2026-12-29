import { afterAll, expect, test } from "bun:test";
import { once } from "node:events";

import {
  mastodonInventoryKey,
  mastodonInventoryFor,
  readMastodonInventory,
} from "@asm/protocols/discovery";
import Redis from "ioredis";

import {
  currentMastodonPosts,
  fenceKeys,
  restrictMastodonTarget,
} from "./mastodon-fences";
import { mastodonFixture } from "./mastodon-fixture";
import {
  createMastodonRefresh,
  mastodonCandidates,
} from "./mastodon-inventory";
import {
  mastodonReconciliation,
  createMastodonResource,
} from "./mastodon-resource";
import { savedMastodonSweep } from "./mastodon-saved";
import { normalizeMastodonStatus } from "./mastodon-status";

if (process.env.ASM_TEST_CONTAINERS !== "1" || !process.env.REDIS_URL) {
  throw new Error("Use the isolated integration runner");
}
const redis = new Redis(process.env.REDIS_URL);
const pause = `${mastodonInventoryKey}:pause`;
const lease = `${mastodonInventoryKey}:lease`;
afterAll(async () => {
  await redis.del(mastodonInventoryKey, lease, pause);
  await redis.quit();
});
test("replicas coalesce public reads and an expired owner cannot replace the newer inventory", async () => {
  const { signal } = new AbortController();
  let calls = 0;
  const start = () =>
    createMastodonRefresh(
      redis,
      signal,
      () => {},
      () => {
        calls += 1;
        return Promise.resolve({ items: [], failed: 0, backoff: 120_000 });
      }
    );
  await Promise.all([start()(), start()()]);
  expect(calls).toBe(1);
  expect(await redis.ttl(lease)).toBeGreaterThan(60);
  expect(await redis.ttl(mastodonInventoryKey)).toBeGreaterThan(0);
  await redis.del(lease, pause);
  const abandoned = createMastodonRefresh(
    redis,
    signal,
    () => {},
    async () => {
      await redis.set(lease, "successor", "EX", 60);
      await redis.set(mastodonInventoryKey, "replacement", "EX", 60);
      return { items: [], failed: 0, backoff: 120_000 };
    }
  );
  await abandoned();
  expect(await redis.get(mastodonInventoryKey)).toBe("replacement");
});

test("a throttled batch that hits the deadline preserves the snapshot and pauses other replicas", async () => {
  await redis.del(lease, pause);
  await redis.set(mastodonInventoryKey, "previous", "EX", 90);
  const replica = redis.duplicate();
  const { signal } = new AbortController();
  try {
    const refresh = createMastodonRefresh(
      redis,
      signal,
      () => {},
      (deadline) =>
        mastodonCandidates(deadline, async (url) => {
          if (url.includes("trends/statuses")) {
            return new Response(null, {
              status: 429,
              headers: { "Retry-After": "300" },
            });
          }
          await once(deadline, "abort");
          throw deadline.reason;
        })
    );
    await refresh();
    expect(await replica.get(mastodonInventoryKey)).toBe("previous");
    expect(await replica.ttl(lease)).toBeGreaterThanOrEqual(290);
    let reads = 0;
    const retry = createMastodonRefresh(
      replica,
      signal,
      () => {},
      () => {
        reads += 1;
        return Promise.resolve({ items: [], failed: 0, backoff: 0 });
      }
    );
    await retry();
    expect(reads).toBe(0);
    await redis.del(lease, pause);
    await retry();
    expect(reads).toBe(1);
  } finally {
    await replica.quit();
  }
}, 15_000);

test("a cancelled worker cannot extend the replacement owner's lease", async () => {
  await redis.del(lease, pause);
  const controller = new AbortController();
  const refresh = createMastodonRefresh(
    redis,
    controller.signal,
    () => {},
    async () => {
      await redis.set(lease, "next", "PX", 20_000);
      await redis.set(mastodonInventoryKey, "new", "EX", 90);
      controller.abort();
      return { items: [], failed: 1, backoff: 300_000 };
    }
  );
  await refresh();
  expect(await redis.get(lease)).toBe("next");
  expect(await redis.pttl(lease)).toBeLessThanOrEqual(20_000);
  expect(await redis.get(mastodonInventoryKey)).toBe("new");
});

test("an origin pause does not suppress another instance or overwrite its inventory", async () => {
  const secondary = mastodonInventoryFor("mastodon.online");
  const secondaryLease = `${secondary}:lease`;
  const { signal } = new AbortController();
  await redis.set(lease, "paused", "EX", 300);
  await redis.set(mastodonInventoryKey, "paused inventory", "EX", 60);
  try {
    const refresh = createMastodonRefresh(
      redis,
      signal,
      () => {},
      () => Promise.resolve({ items: [], failed: 0, backoff: 0 }),
      "mastodon.online"
    );
    await refresh();
    expect(await redis.get(secondary)).toBe("[]");
    expect(await redis.get(mastodonInventoryKey)).toBe("paused inventory");
    expect(await redis.ttl(lease)).toBeGreaterThan(290);
    expect(await redis.ttl(secondaryLease)).toBeLessThanOrEqual(60);
  } finally {
    await redis.del(secondary, secondaryLease);
  }
});

test("the incremental cursor survives replica handoff and advances only with a fenced publication", async () => {
  const origin = "fosstodon.org";
  const inventory = mastodonInventoryFor(origin);
  const cursorKey = `${inventory}:cursor`;
  const lock = `${inventory}:lease`;
  const first = "9007199254740993";
  const second = "9007199254740994";
  const old = new AbortController();
  await redis.set(cursorKey, first, "EX", 60);
  const cursors: (string | undefined)[] = [];
  const refresh = (cancel: boolean) =>
    createMastodonRefresh(
      redis,
      cancel ? old.signal : new AbortController().signal,
      () => {},
      (signal, since) => {
        cursors.push(since);
        return mastodonCandidates(
          signal,
          (url) => {
            if (url.includes("timelines/public")) {
              if (cancel) {
                old.abort();
              }
              return Promise.resolve(
                Response.json([{ id: first }, { id: second }])
              );
            }
            return Promise.resolve(Response.json([]));
          },
          origin,
          since
        );
      },
      origin
    );
  try {
    await refresh(true)();
    expect(await redis.get(cursorKey)).toBe(first);
    await redis.del(lock);
    await refresh(false)();
    expect(cursors).toEqual([first, first]);
    expect(await redis.get(cursorKey)).toBe(second);
  } finally {
    await redis.del(cursorKey, lock, inventory);
  }
});

test("a delayed refresh cannot restore a withdrawn status after a verified 404", async () => {
  const instance = "mastodon.online";
  const key = mastodonInventoryFor(instance);
  const uri = "https://mastodon.online/users/team/statuses/42";
  const controller = new AbortController();
  const read = createMastodonResource(redis, () =>
    Promise.resolve(new Response(null, { status: 404 }))
  );
  try {
    await redis.set(key, JSON.stringify([{ id: uri }]));
    const refresh = createMastodonRefresh(
      redis,
      controller.signal,
      () => {},
      async () => {
        const result = await read(
          new Request(
            `http://localhost/v1/mastodon?${new URLSearchParams({
              kind: "status",
              uri,
            })}`
          )
        );
        expect(result).toEqual({ post: null, items: [] });
        return { items: [], failed: 0, backoff: 0 };
      },
      instance
    );
    await refresh();
    expect(await redis.get(key)).toBeNull();
    expect(await redis.get(`${key}:withdrawn:42`)).toBe("1");
  } finally {
    await redis.del(
      key,
      `${key}:lease`,
      `${key}:generation`,
      `${key}:withdrawn:42`,
      `${key}:budget`
    );
  }
});

test("edits and actor restrictions win over stale profiles, replicated replies and later polling", async () => {
  const now = Date.now();
  const old = normalizeMastodonStatus(mastodonFixture, now);
  const edited = normalizeMastodonStatus(
    {
      ...mastodonFixture,
      edited_at: new Date(now).toISOString(),
      content: "updated",
    },
    now
  );
  if (!old || !edited) {
    throw new Error("Invalid Mastodon fixture");
  }
  const generation = `${mastodonInventoryKey}:generation`;
  const cleanup = [
    lease,
    pause,
    mastodonInventoryKey,
    generation,
    ...fenceKeys(old),
  ];
  const publish = async (post: NonNullable<typeof edited>) => {
    await redis.del(lease);
    await createMastodonRefresh(
      redis,
      new AbortController().signal,
      () => {},
      () => Promise.resolve({ items: [post], failed: 0, backoff: 0 })
    )();
  };
  try {
    await redis.del(...cleanup);
    await publish(old);
    expect(
      JSON.parse((await redis.get(mastodonInventoryKey)) ?? "null")
    ).toEqual([old]);
    expect(await currentMastodonPosts(redis, [edited])).toEqual([edited]);
    expect(await redis.get(mastodonInventoryKey)).toBeNull();
    const copy: typeof old = {
      ...old,
      reading: { instance: "mastodon.online", accountId: "3", statusId: "42" },
    };
    expect(await currentMastodonPosts(redis, [copy, old])).toEqual([]);
    await publish(old);
    expect(await redis.get(mastodonInventoryKey)).toBe("[]");
    await publish(edited);
    expect(
      JSON.parse((await redis.get(mastodonInventoryKey)) ?? "null")
    ).toEqual([edited]);
    await restrictMastodonTarget(
      redis,
      mastodonInventoryKey,
      edited.author.id,
      true
    );
    expect(await redis.get(mastodonInventoryKey)).toBeNull();
    expect(await currentMastodonPosts(redis, [edited])).toEqual([]);
    await publish(edited);
    expect(await redis.get(mastodonInventoryKey)).toBe("[]");
    await restrictMastodonTarget(redis, mastodonInventoryKey, old.id);
    expect(await redis.ttl(fenceKeys(old)[0])).toBe(-1);
  } finally {
    await redis.del(...cleanup);
  }
});

test("withdrawal during the first cold refresh prevents publication without retaining arbitrary misses", async () => {
  const post = normalizeMastodonStatus(mastodonFixture, Date.now());
  if (!post) {
    throw new Error("Invalid fixture");
  }
  const cleanup = [lease, pause, mastodonInventoryKey, ...fenceKeys(post)];
  try {
    await redis.del(...cleanup);
    await createMastodonRefresh(
      redis,
      new AbortController().signal,
      () => {},
      async () => {
        await restrictMastodonTarget(redis, mastodonInventoryKey, post.id);
        return { items: [post], failed: 0, backoff: 0 };
      }
    )();
    expect(await redis.get(mastodonInventoryKey)).toBe("[]");
    expect(await redis.ttl(fenceKeys(post)[0])).toBeGreaterThan(90);
    expect(await currentMastodonPosts(redis, [post])).toEqual([]);
  } finally {
    await redis.del(...cleanup);
  }
});

const batchRow = (id: string) => ({
  ...mastodonFixture,
  id,
  uri: `${mastodonFixture.account.uri}/statuses/${id}`,
  url: `${mastodonFixture.account.url}/${id}`,
});

test("batch hydration keeps only requested public originals and respects withdrawal fences", async () => {
  const read = createMastodonResource(redis, () =>
    Promise.resolve(
      Response.json([
        batchRow("124"),
        batchRow("123"),
        { ...batchRow("125"), visibility: "private" },
        batchRow("9999"),
      ])
    )
  );
  const key = mastodonInventoryKey;
  const denied = `${key}:withdrawn:124`;
  try {
    await redis.set(denied, "1", "EX", 60);
    const request = new Request(
      "http://localhost/v1/mastodon?kind=batch&instance=mastodon.social&ids=123,124,125,126"
    );
    const result = await read(request);
    if (result instanceof Response) {
      throw new TypeError("missing batch");
    }
    expect(result.items.map((post) => post.id)).toEqual([batchRow("123").uri]);
    expect(result).toMatchObject({ partial: true });
    expect(await redis.get(`${key}:revision:9999`)).toBeNull();
  } finally {
    await redis.del(denied, `${key}:revision:123`, `${key}:budget`);
  }
});

test("direct gallery reads retain all verified photo sources only for the current revision", async () => {
  const attachments = [333, 334].map((suffix) => ({
    type: "image",
    id: `111222${suffix}`,
    url: `https://files.mastodon.social/media_attachments/files/111/222/${suffix}/original/photo.jpeg`,
    remote_url: null,
    description: "Birds",
    meta: { original: { width: 1200, height: 900 } },
  }));
  const status = { ...mastodonFixture, media_attachments: attachments };
  const post = normalizeMastodonStatus(status, Date.now());
  if (!post) {
    throw new Error("Invalid photo fixture");
  }
  const direct = `${mastodonInventoryKey}:direct:${status.id}`;
  const read = createMastodonResource(redis, () =>
    Promise.resolve(Response.json(status))
  );
  await redis.del(direct, ...fenceKeys(post));
  try {
    await read(
      new Request(
        `https://coordinator.test/v1/mastodon?${new URLSearchParams({ kind: "status", uri: post.id })}`
      )
    );
    expect(
      await redis.hmget(direct, ...post.media.map((image) => image.url))
    ).toEqual(attachments.map((image) => image.url));
    expect(await redis.ttl(direct)).toBeGreaterThan(0);
    expect(await redis.ttl(direct)).toBeLessThanOrEqual(90);
    await currentMastodonPosts(redis, [
      { ...post, revision: new Date(Date.now() + 1000).toISOString() },
    ]);
    expect(await redis.exists(direct)).toBe(0);
  } finally {
    await redis.del(direct, ...fenceKeys(post));
  }
});

test("a verified clip is bound to its revision and removed with the next snapshot", async () => {
  const key = `${mastodonInventoryKey}:clips`;
  const url =
    "https://files.mastodon.social/media_attachments/files/111/222/333/original/film.mp4";
  const video = {
    type: "video",
    url,
    id: "111222333",
    remote_url: null,
    description: "Birds",
    meta: { original: { width: 320, height: 480 } },
  };
  const status = { ...mastodonFixture, media_attachments: [video] };
  const post = normalizeMastodonStatus(status, Date.now());
  const resource = post?.media[0]?.url;
  expect(post?.media[0]?.type).toBe("video");
  if (!post || !resource) {
    throw new Error("No clip fixture");
  }
  expect(
    normalizeMastodonStatus(
      { ...status, media_attachments: [video, video] },
      Date.now()
    )
  ).toBeNull();
  expect(
    normalizeMastodonStatus(
      { ...status, media_attachments: [{ ...video, type: "image" }] },
      Date.now()
    )
  ).toBeNull();
  const { signal } = new AbortController();
  await redis.del(lease, pause, ...fenceKeys(post));
  try {
    const refresh = createMastodonRefresh(
      redis,
      signal,
      () => {},
      () =>
        mastodonCandidates(signal, () =>
          Promise.resolve(Response.json([status]))
        )
    );
    await refresh();
    expect(await redis.hget(key, resource)).toBe(url);
    expect(await redis.get(mastodonInventoryKey)).not.toContain(url);
    await redis.del(lease);
    await createMastodonRefresh(
      redis,
      signal,
      () => {},
      () => Promise.resolve({ items: [], failed: 0, backoff: 0 })
    )();
    expect(await redis.exists(key)).toBe(0);
    await redis.del(mastodonInventoryKey);
    const direct = `${mastodonInventoryKey}:direct:${status.id}`;
    const read = createMastodonResource(redis, (target) => {
      const { pathname } = new URL(target);
      if (pathname.endsWith("/lookup")) {
        return Promise.resolve(Response.json(status.account));
      }
      return Promise.resolve(
        Response.json(pathname.endsWith("/statuses") ? [status] : status)
      );
    });
    const get = (query: Record<string, string>) =>
      read(
        new Request(
          `https://coordinator.test/v1/mastodon?${new URLSearchParams(query)}`
        )
      );
    await get({ kind: "feed", actor: status.account.uri, tab: "media" });
    expect(await redis.hget(direct, resource)).toBe(url);
    expect(await redis.ttl(direct)).toBeGreaterThan(0);
    expect(await redis.ttl(direct)).toBeLessThanOrEqual(90);
    await redis.del(direct);
    await get({ kind: "status", uri: status.uri });
    expect(await redis.hget(direct, resource)).toBe(url);
    expect(await redis.exists(key, mastodonInventoryKey)).toBe(0);
    await restrictMastodonTarget(redis, mastodonInventoryKey, post.id);
    await get({ kind: "status", uri: status.uri });
    expect(await redis.exists(direct)).toBe(0);
  } finally {
    await redis.del(
      key,
      lease,
      pause,
      mastodonInventoryKey,
      ...fenceKeys(post),
      `${mastodonInventoryKey}:direct:${status.id}`
    );
  }
});

test("missed withdrawals reconcile outside trends and evict clip pointers without tombstoning outages", async () => {
  const key = mastodonInventoryKey;
  const post = normalizeMastodonStatus(batchRow("820429"), Date.now());
  if (!post) {
    throw new Error("Invalid fixture");
  }
  const recent = `${key}:recent`;
  const clips = `${key}:clips`;
  const cleanup = [
    key,
    lease,
    pause,
    recent,
    clips,
    ...fenceKeys(post),
    `${key}:budget`,
    `${key}:generation`,
  ];
  const { signal } = new AbortController();
  let code = 503;
  let reads = 0;
  const sweep = mastodonReconciliation(
    redis,
    (url) => {
      reads += 1;
      return Promise.resolve(
        url.includes("statuses?")
          ? Response.json([])
          : new Response(null, { status: code })
      );
    },
    "mastodon.social"
  );
  try {
    await redis.del(...cleanup);
    await redis.set(lease, "new");
    await redis.set(key, JSON.stringify([post]));
    await redis.hset(clips, "a", "b");
    await redis.zadd(recent, 0, post.id);
    await sweep(signal, "stale");
    expect(reads).toBe(0);
    await sweep(signal, "new");
    expect(reads).toBe(2);
    expect(await redis.exists(key, clips)).toBe(0);
    expect(await redis.ttl(fenceKeys(post)[0])).toBeGreaterThan(0);
    await redis.zadd(recent, 0, post.id);
    code = 410;
    await sweep(signal, "new");
    expect(await redis.ttl(fenceKeys(post)[0])).toBe(-1);
    expect(await redis.zcard(recent)).toBe(0);
    expect(await currentMastodonPosts(redis, [post])).toEqual([]);
  } finally {
    await redis.del(...cleanup);
  }
});

test("idle durable references survive Redis loss and a replaced sweep cannot advance the cursor", async () => {
  const key = mastodonInventoryKey;
  const row = batchRow("820436");
  const post = normalizeMastodonStatus(row, Date.now());
  if (!post) {
    throw new Error("Fixture unavailable");
  }
  const savedLease = `${key}:saved:lease`;
  const after = `${key}:saved:after`;
  const cleanup = [
    key,
    pause,
    savedLease,
    after,
    `${key}:budget`,
    `${key}:recent`,
    `${key}:generation`,
    ...fenceKeys(post),
  ];
  let calls = 0;
  let mode = "replace";
  const registry = async (url: string) => {
    calls += 1;
    expect(new URL(url).searchParams.get("mastodon")).toBe("mastodon.social");
    if (mode === "replace") {
      await redis.set(savedLease, "successor");
    }
    return Response.json({ refs: [post.id], more: true });
  };
  const reads: string[] = [];
  const sweep = savedMastodonSweep(
    redis,
    (url) => {
      reads.push(url);
      return Promise.resolve(
        url.includes("statuses?")
          ? Response.json([])
          : new Response(null, { status: 410 })
      );
    },
    "mastodon.social",
    { asmUrl: "https://web.test", token: "fixture" },
    registry
  );
  const run = () => sweep(new AbortController().signal);
  try {
    await redis.del(...cleanup);
    await run();
    expect(reads).toEqual([]);
    expect(await redis.get(savedLease)).toBe("successor");
    expect(await redis.get(after)).toBeNull();
    mode = "withdraw";
    await redis.del(savedLease);
    await Promise.all([run(), run()]);
    expect(calls).toBe(2);
    expect(reads).toHaveLength(2);
    expect(await redis.get(after)).toBe(post.id);
    expect(await redis.ttl(fenceKeys(post)[0])).toBe(-1);
    expect(await currentMastodonPosts(redis, [post])).toEqual([]);
    await redis.del(savedLease);
    await run();
    expect(reads).toHaveLength(2);
  } finally {
    await redis.del(...cleanup);
  }
});

test("20 avatars and 20 attachments share simultaneous checks and leave room for detail", async () => {
  const budget = `${mastodonInventoryKey}:budget`;
  await redis.del(budget, pause);
  const people = Array.from({ length: 20 }, (_, i) => {
    const name = `reader${i}`;
    const id = String(42_500 + i);
    const account = {
      ...mastodonFixture.account,
      username: name,
      acct: name,
      id,
      uri: `https://mastodon.social/users/${name}`,
      url: `https://mastodon.social/@${name}`,
    };
    return {
      ...mastodonFixture,
      id,
      uri: `${account.uri}/statuses/${id}`,
      url: `${account.url}/${id}`,
      account,
    };
  });
  const calls: string[] = [];
  const read = createMastodonResource(redis, (target) => {
    const url = new URL(target);
    calls.push(url.pathname);
    if (url.pathname.endsWith("/lookup")) {
      return Promise.resolve(
        Response.json(
          people.find(
            (row) => row.account.username === url.searchParams.get("acct")
          )?.account
        )
      );
    }
    if (url.pathname.endsWith("/statuses")) {
      return Promise.resolve(
        Response.json(
          people
            .filter((row) => url.searchParams.getAll("id[]").includes(row.id))
            .toReversed()
        )
      );
    }
    return Promise.resolve(
      Response.json(people.find((row) => url.pathname.endsWith(`/${row.id}`)))
    );
  });
  const get = (params: Record<string, string>) =>
    read(
      new Request(
        `https://coordinator.test/v1/mastodon?${new URLSearchParams(params)}`
      )
    );
  try {
    const [first] = people;
    if (!first) {
      throw new Error("Missing test status");
    }
    const requests: Record<string, string>[] = [];
    for (const { uri, account } of people) {
      requests.push(
        { kind: "profile", actor: account.uri, media: "1" },
        { kind: "status", uri, media: "1" }
      );
    }
    const result = await Promise.all(
      [...requests, ...requests].map((params) => get(params))
    );
    expect(result).toMatchObject(
      [...people, ...people].flatMap((row) => [
        { author: { id: row.account.uri } },
        { post: { id: row.uri } },
      ])
    );
    expect(calls).toHaveLength(21);
    expect(await redis.get(budget)).toBe("21");
    await redis.set(budget, "28", "EX", 60);
    const denied = await get({
      kind: "status",
      uri: first.uri,
      media: "1",
    });
    expect(denied).toBeInstanceOf(Response);
    expect(await redis.get(budget)).toBe("28");
    // Start the limited request first for each shared URL.
    const [attachment, detail, duplicate, avatar, profile] = await Promise.all([
      get({ kind: "status", uri: first.uri, media: "1" }),
      get({ kind: "status", uri: first.uri }),
      get({ kind: "status", uri: first.uri }),
      get({ kind: "profile", actor: first.account.uri, media: "1" }),
      get({ kind: "profile", actor: first.account.uri }),
    ]);
    expect(attachment).toBeInstanceOf(Response);
    expect(avatar).toBeInstanceOf(Response);
    expect(detail).toMatchObject({ post: { id: first.uri } });
    expect(duplicate).toMatchObject({ post: { id: first.uri } });
    expect(profile).toMatchObject({ author: { id: first.account.uri } });
    expect(await redis.get(budget)).toBe("30");
    expect(calls).toHaveLength(23);
  } finally {
    await redis.del(
      budget,
      ...people.flatMap((row) => [
        `${mastodonInventoryKey}:revision:${row.id}`,
        `${mastodonInventoryKey}:withdrawn:${row.id}`,
      ])
    );
    await redis.zrem(
      `${mastodonInventoryKey}:recent`,
      ...people.map((row) => row.uri)
    );
  }
});

test("rotating public tag results survive a refresh only after successful origin revalidation", async () => {
  const row = {
    ...mastodonFixture,
    id: "610044",
    uri: mastodonFixture.uri.replace("/123", "/610044"),
    url: mastodonFixture.url.replace("/123", "/610044"),
  };
  const batches: string[][] = [];
  const run = async (pass: number) => {
    await redis.del(lease);
    const refresh = createMastodonRefresh(
      redis,
      new AbortController().signal,
      () => {},
      (signal, since, previous) =>
        mastodonCandidates(
          signal,
          (url) => {
            const request = new URL(url);
            if (
              request.pathname.endsWith("/statuses") &&
              request.searchParams.has("id[]")
            ) {
              batches.push(request.searchParams.getAll("id[]"));
              return Promise.resolve(
                Response.json(
                  pass === 2
                    ? []
                    : [
                        pass === 0
                          ? row
                          : {
                              ...row,
                              content: "Updated report",
                              edited_at: new Date().toISOString(),
                            },
                      ]
                )
              );
            }
            return Promise.resolve(
              Response.json(
                pass === 0 && request.pathname.includes("/trends/statuses")
                  ? [row]
                  : []
              )
            );
          },
          "mastodon.social",
          since,
          false,
          previous
        )
    );
    await refresh();
    return JSON.parse((await redis.get(mastodonInventoryKey)) ?? "null");
  };
  await redis.del(lease, pause, mastodonInventoryKey);
  try {
    expect(await run(0)).toMatchObject([{ id: row.uri }]);
    expect(await run(1)).toMatchObject([
      { id: row.uri, text: "Updated report" },
    ]);
    expect(await run(2)).toEqual([]);
    expect(await run(3)).toEqual([]);
    expect(batches).toEqual([[row.id], [row.id], [row.id]]);
  } finally {
    await redis.del(lease, pause, mastodonInventoryKey);
  }
});

test("a legacy snapshot remains readable while overflow follows revisions and withdrawals", async () => {
  const key = mastodonInventoryKey;
  const clips = `${key}:clips`;
  const rows = Array.from({ length: 60 }, (_, index) => {
    const post = normalizeMastodonStatus(
      batchRow(String(880_000 + index)),
      Date.now()
    );
    if (!post) {
      throw new Error("Invalid Mastodon fixture");
    }
    return post;
  });
  const last = rows.at(-1);
  if (!last) {
    throw new Error("Missing overflow row");
  }
  const cleanup = [
    key,
    clips,
    lease,
    pause,
    `${key}:generation`,
    `${key}:recent`,
    ...rows.flatMap(fenceKeys),
  ];
  const read = async () =>
    JSON.parse(
      (await readMastodonInventory(redis, key)) ?? "[]"
    ) as typeof rows;
  try {
    await redis.del(...cleanup);
    await createMastodonRefresh(
      redis,
      new AbortController().signal,
      () => {},
      () => Promise.resolve({ items: rows, failed: 0, backoff: 0 })
    )();
    expect(JSON.parse((await redis.get(key)) ?? "[]")).toEqual(
      rows.slice(0, 24)
    );
    expect(await read()).toEqual(rows);
    expect(await redis.ttl(clips)).toBeGreaterThan(0);
    // An older coordinator can update the fence without seeing this row.
    const [withdrawn, version] = fenceKeys(last);
    await redis.set(withdrawn, "1", "EX", 60);
    expect(await read()).toEqual(rows.slice(0, 59));
    await redis.del(withdrawn);
    await redis.set(version, String(Date.now()), "EX", 60);
    expect(await read()).toEqual(rows.slice(0, 59));
    await restrictMastodonTarget(redis, key, last.id);
    expect(await redis.exists(key, clips)).toBe(0);
    expect(await read()).toEqual([]);
  } finally {
    await redis.del(...cleanup);
  }
});
