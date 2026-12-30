import { expect, spyOn, test } from "bun:test";

import { mastodonOperation } from "../reader/mastodon-read";
import { mastodonFixture } from "./mastodon-fixture";
import { mastodonCandidates, mastodonRefreshSlot } from "./mastodon-inventory";
import { normalizeMastodonStatus } from "./mastodon-status";
import { OriginSampling } from "./origin-sampling";

function original(number: number, subject: string, author = number) {
  const id = String(number);
  const name = `person${author}`;
  const account = {
    ...mastodonFixture.account,
    id: String(author),
    username: name,
    acct: name,
    uri: `https://mastodon.social/users/${name}`,
    url: `https://mastodon.social/@${name}`,
  };
  return {
    ...mastodonFixture,
    id,
    account,
    uri: `${account.uri}/statuses/${id}`,
    url: `${account.url}/${id}`,
    created_at: new Date(Date.now() - 5000).toISOString(),
    tags: [{ name: subject }],
    favourites_count: 0,
    reblogs_count: 0,
    replies_count: 0,
    quotes_count: 0,
  };
}

function clip(number: number, likes: number) {
  return {
    ...original(number, "animation", 42),
    favourites_count: likes,
    media_attachments: [
      {
        type: "gifv",
        url: "https://files.mastodon.social/media_attachments/files/111/222/333/original/film.mp4",
        id: "111222333",
        remote_url: null,
        description: "Flight",
        meta: { original: { width: 720, height: 480, duration: 12 } },
      },
    ],
  };
}

test("an endorsed short clip wins before author deduplication and is checked again on rotation", async () => {
  const popularText = { ...original(101, "art", 42), favourites_count: 30 };
  const endorsed = clip(103, 1);
  const quiet = { ...clip(102, 0), replies_count: 15 };
  const batches: string[][] = [];
  const sample = (
    previous: Awaited<ReturnType<typeof mastodonCandidates>>["items"],
    visible: boolean
  ) =>
    mastodonCandidates(
      new AbortController().signal,
      (raw) => {
        const url = new URL(raw);
        const kind = mastodonOperation(url);
        if (kind === "batch") {
          batches.push(url.searchParams.getAll("id[]"));
          return Promise.resolve(Response.json(visible ? [endorsed] : []));
        }
        if (kind === "trends") {
          return Promise.resolve(Response.json([popularText]));
        }
        return Promise.resolve(
          Response.json(
            kind === "clips" && !previous.length ? [quiet, endorsed] : []
          )
        );
      },
      "mastodon.social",
      undefined,
      true,
      previous,
      undefined,
      { global: ["motion"] }
    );
  const first = await sample([], true);
  expect(first.items.map((post) => post.id)).toEqual([endorsed.uri]);
  const missing = await sample(first.items, false);
  expect(missing.items).toEqual([]);
  expect(missing.clips).toBeUndefined();
  expect(batches).toEqual([["103"], ["103"]]);
});

test("expired, foreign and week-old candidates never consume verification slots", async () => {
  const now = Date.now();
  const post = normalizeMastodonStatus(original(200, "anime"), now);
  if (!post) {
    throw new Error("invalid fixture");
  }
  const old = new Date(now - 7 * 86_400_000).toISOString();
  const batches: string[] = [];
  const result = await mastodonCandidates(
    new AbortController().signal,
    (raw) => {
      if (mastodonOperation(new URL(raw)) === "batch") {
        batches.push(raw);
      }
      return Promise.resolve(
        Response.json([{ ...original(201, "anime"), created_at: old }])
      );
    },
    "mastodon.social",
    undefined,
    true,
    [
      { ...post, countersObservedAt: now - 90_000 },
      { ...post, createdAt: old },
      {
        ...post,
        author: { ...post.author, id: "https://mastodon.online/users/other" },
      },
    ]
  );
  expect(batches).toEqual([]);
  expect(result.items).toEqual([]);
});

test("a full rotation rechecks sparse subjects between reads with one bounded companion request", async () => {
  const start = Math.floor(Date.now() / 540_000) * 540_000;
  const clock = spyOn(Date, "now");
  let previous: Awaited<ReturnType<typeof mastodonCandidates>>["items"] = [];
  const pool = new Map<string, ReturnType<typeof original>>();
  const pages = new Map<string, ReturnType<typeof original>[]>();
  const counts = new Map<string, number>();
  const misses = new Set(["anime", "manga"]);
  try {
    for (let minute = 0; minute < 12; minute += 1) {
      clock.mockReturnValue(start + minute * 60_000);
      const batches: string[][] = [];
      const tags = new Set<string>();
      // oxlint-disable-next-line no-await-in-loop -- each refresh can use only the previously verified inventory
      const result = await mastodonCandidates(
        new AbortController().signal,
        (raw) => {
          const url = new URL(raw);
          const kind = mastodonOperation(url);
          if (kind === "batch") {
            const ids = url.searchParams.getAll("id[]");
            batches.push(ids);
            return Promise.resolve(
              Response.json(ids.map((id) => pool.get(id)))
            );
          }
          if (kind === "tags") {
            return Promise.resolve(
              Response.json([{ name: "hot" }, { name: "busy" }])
            );
          }
          const topic = url.pathname.split("/").at(-1) ?? "none";
          if (kind === "tag") {
            tags.add(topic);
            counts.set(topic, (counts.get(topic) ?? 0) + 1);
          }
          // Simulate a failed second read of each scarce subject. The public
          // batch endpoint is still available to confirm the prior originals.
          if (counts.get(topic) === 2 && misses.delete(topic)) {
            return Promise.resolve(new Response(null, { status: 503 }));
          }
          if (!pages.has(topic)) {
            const sparse = ["anime", "manga", "cosplay"].includes(topic);
            const rows = Array.from({ length: sparse ? 2 : 20 }, () => {
              const row = original(1000 + pool.size, topic);
              row.favourites_count = sparse ? 1 : 100;
              pool.set(row.id, row);
              return row;
            });
            pages.set(topic, rows);
          }
          return Promise.resolve(Response.json(pages.get(topic)));
        },
        "mastodon.social",
        undefined,
        false,
        previous,
        undefined,
        {
          local: ["cosplay"],
          global: [
            "anime",
            "manga",
            "fanart",
            "animation",
            "gamedev",
            "opensource",
            "science",
            "visualnovel",
          ],
        }
      );
      expect(tags.size).toBeGreaterThanOrEqual(4);
      expect(tags.size).toBeLessThanOrEqual(5);
      expect(batches.map((group) => group.length)).toEqual([20, 20, 20]);
      expect(new Set(batches.flat()).size).toBe(60);
      previous = result.items;
      if (minute >= 1) {
        const representative = previous.find((post) =>
          post.tags?.includes("cosplay")
        );
        expect(representative?.countersObservedAt).toBe(Date.now());
      }
      if (minute >= 4) {
        for (const topic of ["anime", "manga"]) {
          const confirmed = previous.filter((post) =>
            post.tags?.includes(topic)
          );
          expect(confirmed.map((post) => post.countersObservedAt)).toEqual([
            Date.now(),
            Date.now(),
          ]);
        }
      }
    }
    expect(counts.get("anime")).toBe(3);
    expect(counts.get("manga")).toBe(3);
    expect(counts.get("cosplay")).toBe(12);
    expect(counts.get("visualnovel")).toBe(3);
    for (const name of [
      "fanart",
      "animation",
      "gamedev",
      "opensource",
      "science",
    ]) {
      expect(counts.has(name)).toBe(true);
    }
  } finally {
    clock.mockRestore();
  }
});

test("an older popular status cannot crowd out a fresh original by the same author", async () => {
  const earlier = normalizeMastodonStatus(
    { ...original(400, "art", 21), favourites_count: 100 },
    Date.now()
  );
  if (!earlier) {
    throw new Error("invalid fixture");
  }
  const fresh = original(401, "anime", 21);
  const result = await mastodonCandidates(
    new AbortController().signal,
    (raw) => {
      const kind = mastodonOperation(new URL(raw));
      return Promise.resolve(
        Response.json(kind === "tag" || kind === "batch" ? [fresh] : [])
      );
    },
    "mastodon.social",
    undefined,
    true,
    [earlier]
  );
  expect(result.items.map((post) => post.id)).toEqual([fresh.uri]);
});

test("a heartbeat staggers seeds and a failed verification never counts as a sampled success", async () => {
  expect(
    Array.from({ length: 9 }, (_, index) =>
      mastodonRefreshSlot(index * 1000, 4)
    )
  ).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 0]);
  const metrics: unknown[] = [];
  const result = await mastodonCandidates(
    new AbortController().signal,
    (url) => {
      const kind = mastodonOperation(new URL(url));
      if (kind === "batch") {
        return Promise.resolve(new Response(null, { status: 503 }));
      }
      return Promise.resolve(
        Response.json(kind === "trends" ? [original(123, "art")] : [])
      );
    },
    "mastodon.social",
    undefined,
    false,
    [],
    (summary) => metrics.push(summary)
  );
  expect(result.items).toEqual([]);
  expect(metrics[0]).toMatchObject({
    selected: 1,
    verificationFailures: 1,
    samplingFailures: 0,
    cancelled: false,
  });
});

test("a blocked trend request cannot idle the second slot or prevent a deeper local subject read", async () => {
  const trend = Promise.withResolvers<Response>();
  const fresh = original(700, "art");
  const sampler = new OriginSampling();
  sampler.record("art", 1, Date.now(), 20);
  const paths: string[] = [];
  let active = 0;
  let peak = 0;
  const result = await mastodonCandidates(
    new AbortController().signal,
    async (raw) => {
      const url = new URL(raw);
      const kind = mastodonOperation(url);
      paths.push(raw);
      active += 1;
      peak = Math.max(peak, active);
      try {
        if (kind === "trends") {
          return await trend.promise;
        }
        if (kind === "tag") {
          trend.resolve(Response.json([]));
          if (!url.pathname.endsWith("/art")) {
            return Response.json([]);
          }
          expect(url.searchParams.get("limit")).toBe("40");
          return Response.json([
            ...Array.from({ length: 20 }, () => ({})),
            fresh,
          ]);
        }
        if (kind === "batch") {
          expect(url.searchParams.getAll("id[]")).toEqual(["700"]);
          return Response.json([fresh]);
        }
        return Response.json([]);
      } finally {
        active -= 1;
      }
    },
    "mastodon.social",
    undefined,
    false,
    [],
    undefined,
    { sampler, local: ["art"], global: ["subject1", "subject2"] }
  );
  expect(result.items.map((post) => post.id)).toEqual([fresh.uri]);
  expect(peak).toBe(2);
  expect(
    paths.filter((path) => path.includes("/tag/") && path.endsWith("limit=40"))
  ).toHaveLength(1);
  expect(paths).toHaveLength(7);
});

test("peer sampling pauses only a failing operation and recovers on a successful probe", async () => {
  const sampler = new OriginSampling();
  const operations: string[] = [];
  const run = () =>
    mastodonCandidates(
      new AbortController().signal,
      (url) => {
        const kind = mastodonOperation(new URL(url));
        if (kind) {
          operations.push(kind);
        }
        return Promise.resolve(
          kind === "trends"
            ? new Response(null, { status: 503 })
            : Response.json([])
        );
      },
      "mastodon.social",
      undefined,
      false,
      [],
      undefined,
      { peerPosition: 0, sampler, global: ["photography"] }
    );
  await run();
  await run();
  operations.length = 0;
  await run();
  expect(operations).not.toContain("trends");
  expect(operations).toContain("public");
  expect(sampler.canSample("trends", Date.now() + 121_000)).toBe(true);
  sampler.sampleResult("trends", true, Date.now() + 121_000);
  sampler.sampleResult("trends", false, Date.now() + 182_000);
  expect(sampler.canSample("trends", Date.now() + 183_000)).toBe(true);
});

test("slow clip searches cool down without pausing ordinary subject coverage", async () => {
  const sampler = new OriginSampling();
  const operations: string[] = [];
  const run = () =>
    mastodonCandidates(
      new AbortController().signal,
      (raw) => {
        const kind = mastodonOperation(new URL(raw));
        if (kind) {
          operations.push(kind);
        }
        return Promise.resolve(
          kind === "clips"
            ? new Response(null, { status: 503 })
            : Response.json([])
        );
      },
      "mastodon.social",
      undefined,
      true,
      [],
      undefined,
      { sampler, local: ["art"], global: ["animation"] }
    );
  await run();
  await run();
  expect(operations.filter((kind) => kind === "clips")).toHaveLength(2);
  operations.length = 0;
  await run();
  expect(operations).not.toContain("clips");
  expect(operations).toContain("tag");
  expect(operations).toContain("trends");
});
