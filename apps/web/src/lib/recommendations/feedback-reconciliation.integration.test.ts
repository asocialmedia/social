import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";

import {
  attributeFeedPage,
  closePrisma,
  getPostDataQuery,
  mapPostData,
  prisma,
  readNetworkPreferences,
  redis,
  saveNetworkPreferences,
} from "@asm/db";
import { submitRecommendationEvents } from "@asocialmedia/mobile/src/features/gusts/lib/gusts-api";
import { RecommendationQueue } from "@asocialmedia/mobile/src/features/gusts/lib/recommendation-tracker";
import { createFeedbackJournal } from "@asocialmedia/mobile/src/features/network/lib/feedback-journal";
import type { FeedbackDisk } from "@asocialmedia/mobile/src/features/network/lib/feedback-journal";
import { createObservationQueue } from "@asocialmedia/mobile/src/features/network/lib/observation-queue";
import { IDBFactory } from "fake-indexeddb";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import { createFeedbackDelivery } from "./feedback-delivery";
import { createBrowserJournal } from "./feedback-journal";
import { signNetworkObservation } from "./network-observation";

const users = disposableUsers("Feedback reconciliation");
const tables = prisma.orm.public;
const cacheKeys = new Set<string>();
let reader: string;
let sessionReader: string;
let author: string;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => ({ user: { id: sessionReader } }),
}));
const { POST: feedback } =
  await import("@/app/api/recommendations/events/route");
const { POST: learn } = await import("@/app/api/network/events/route");
const { POST: views } = await import("@/app/api/views/batch/route");

beforeEach(async () => {
  [reader, author] = await Promise.all([users.create(), users.create()]);
  sessionReader = reader;
});

afterEach(async () => {
  const minute = Math.floor(Date.now() / 60_000);
  for (const window of [minute - 1, minute, minute + 1]) {
    cacheKeys.add(`ratelimit:network-learning:${reader}:${window}`);
    cacheKeys.add(`ratelimit:views-batch:${reader}:${window}`);
    for (const account of [reader, author]) {
      cacheKeys.add(
        `ratelimit:recommendation-events:user:${account}:${window}`
      );
    }
  }
  cacheKeys.add(`rec:suggestions:version:${reader}`);
  setSystemTime();
  if (cacheKeys.size) {
    await redis.del(...cacheKeys);
  }
  cacheKeys.clear();
  await tables.RecommendationEvents.where((row) =>
    row.userId.in([reader, author])
  ).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

type Platform = "web" | "mobile";
type EventType = "IMPRESSION" | "DWELL";
type Send = (request: Request) => Promise<Response>;
const base = "http://localhost";
const createPost = () =>
  tables.Posts.create({
    userId: author,
    content: "Generated card",
    viewCount: 0,
  });

// Keep only the encrypted bytes and key between queue instances.
function mobileDisk(): FeedbackDisk {
  let data: string | undefined;
  let key: string | null = null;
  return {
    read: () => Promise.resolve(data),
    readKey: () => Promise.resolve(key),
    write: (value) => {
      data = value;
      return Promise.resolve();
    },
    writeKey: (value) => {
      key = value;
      return Promise.resolve();
    },
    random: (size) =>
      Promise.resolve(crypto.getRandomValues(new Uint8Array(size))),
  };
}
function harness(platform: Platform, send: Send) {
  const disk = mobileDisk();
  const database = new IDBFactory();
  const now = Date.now();
  const login = crypto.randomUUID();
  return async function open(elapsedMs: number, binding = login) {
    setSystemTime(new Date(now + elapsedMs));
    if (platform === "web") {
      const storage = createBrowserJournal(binding, database, () =>
        Promise.resolve(() => {})
      );
      const client = createFeedbackDelivery(
        (path, init) => send(new Request(base + path, init)),
        () => true,
        () => {}
      );
      await client.setViewer(reader, storage);
      return {
        track: (postId: string, eventType: EventType, requestId?: string) =>
          client.push(reader, {
            postId,
            eventType,
            requestId,
            eventId: crypto.randomUUID(),
            durationMs: eventType === "DWELL" ? 6000 : undefined,
          }),
        flush: client.flush,
        size: client.size,
        suspend: async () => {
          await storage.settled();
          await storage.close();
        },
      };
    }
    const storage = createFeedbackJournal(disk, binding);
    const baseFetch = Object.assign(
      (url: string | URL | Request, init?: RequestInit) =>
        send(new Request(url, init)),
      { preconnect: fetch.preconnect }
    );
    const client = new RecommendationQueue(
      (events) =>
        submitRecommendationEvents(events, {
          apiBase: base,
          viewerId: reader,
          baseFetch,
        }),
      {
        now: () => Date.now(),
        setTimeout: () => setTimeout(() => {}, 1),
        clearTimeout,
      },
      storage
    );
    await client.ready();
    return {
      track: (postId: string, eventType: EventType, requestId?: string) =>
        client.push(
          eventType,
          postId,
          eventType === "DWELL" ? 6000 : undefined,
          undefined,
          requestId
        ),
      flush: () => client.flush(),
      size: () => client.size,
      suspend: async () => {
        await storage.settled();
      },
    };
  };
}

const storedCounts = () => tables.Posts.where({ userId: author }).all();
function checkPlatform(platform: Platform) {
  test(`${platform} reconciles distinct observations through offline loss and a lost post-commit reply`, async () => {
    const posts = await Promise.all(Array.from({ length: 8 }, createPost));
    const rows = await getPostDataQuery(prisma.orm, reader)
      .where((row) => row.id.in(posts.map((post) => post.id)))
      .all();
    const shown = await attributeFeedPage(
      reader,
      rows.map(mapPostData),
      new Map()
    );
    expect(shown).toHaveLength(posts.length);
    const requestId = shown[0].recommendation?.requestId;
    if (!requestId) {
      throw new Error("Missing generated exposure");
    }
    cacheKeys.add(`rec:exposure:v1:${reader}:${requestId}`);
    const replies: number[] = [];
    let attempts = 0;
    const open = harness(platform, async (request) => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(null, { status: 503 });
      }
      const response = await feedback(request);
      const receipt = await response.clone().json();
      replies.push(receipt.accepted);
      if (attempts === 2) {
        throw new Error("Response lost after commit");
      }
      return response;
    });
    const first = await open(0);
    for (const post of shown) {
      cacheKeys.add(`rec:last-impression:v1:${reader}:${post.id}`);
      first.track(post.id, "IMPRESSION", requestId);
      first.track(post.id, "DWELL", requestId);
    }
    await first.flush();
    await first.suspend();
    const expected = shown.length * 2;
    expect(first.size()).toBe(expected);
    const persisted = () =>
      tables.RecommendationEvents.where({ userId: reader }).all();
    expect(await persisted()).toHaveLength(0);
    const second = await open(5000);
    expect(second.size()).toBe(expected);
    await second.flush();
    await second.suspend();
    expect(second.size()).toBe(expected);
    expect(await persisted()).toHaveLength(expected);
    const third = await open(15_000);
    await third.flush();
    await third.suspend();
    expect(third.size()).toBe(0);
    expect(replies).toEqual([expected, expected]);
    const final = await persisted();
    expect(final).toHaveLength(expected);
    for (const [position, post] of shown.entries()) {
      const matching = final.filter((event) => event.postId === post.id);
      expect(matching.map((event) => event.eventType).toSorted()).toEqual([
        "DWELL",
        "IMPRESSION",
      ]);
      for (const event of matching) {
        expect(event.rankingContext).toMatchObject({ position, requestId });
      }
    }
    const before = await storedCounts();
    expect(before.every((post) => post.viewCount === 0)).toBe(true);
    const claim = (client: string) =>
      views(
        new Request(`${base}/api/views/batch`, {
          method: "POST",
          body: JSON.stringify({
            client,
            viewerId: reader,
            postIds: shown.map((post) => post.id),
          }),
        })
      );
    const claims = await Promise.all([claim("web"), claim("native")]);
    expect(claims.map((r) => r.status)).toEqual([200, 200]);
    const results = Object.fromEntries(shown.map((post) => [post.id, 1]));
    const bodies = await Promise.all(claims.map((response) => response.json()));
    for (const body of bodies) {
      expect(body).toEqual({ success: true, results, unavailableIds: [] });
    }
    const after = await storedCounts();
    expect(after).toHaveLength(shown.length);
    expect(after.every((post) => post.viewCount === 1)).toBe(true);
    console.info(
      JSON.stringify({
        event: "synthetic.feedback",
        platform,
        attempts,
        queued: expected,
        acknowledged: replies.at(-1),
        durable: final.length,
        impressions: final.filter((event) => event.eventType === "IMPRESSION")
          .length,
        positionsJoined: final.filter((event) => event.rankingContext !== null)
          .length,
        elapsedMs: 15_000,
        publicClaims: shown.length * 2,
        increments: after.length,
      })
    );
  }, 30_000);

  test(`${platform} discards expired or foreign recovery and retires a server-side reader mismatch`, async () => {
    const post = await createPost();
    const statuses: number[] = [];
    const open = harness(platform, async (request) => {
      const response = await feedback(request);
      statuses.push(response.status);
      return response;
    });
    const original = await open(0);
    original.track(post.id, "IMPRESSION");
    await original.suspend();
    const expired = await open(900_010);
    await expired.flush();
    expect(expired.size()).toBe(0);
    expired.track(post.id, "IMPRESSION");
    await expired.suspend();
    const next = await open(901_000, crypto.randomUUID());
    await next.flush();
    expect(next.size()).toBe(0);
    sessionReader = author;
    next.track(post.id, "IMPRESSION");
    await next.flush();
    await next.suspend();
    expect(next.size()).toBe(0);
    expect(statuses).toEqual([409]);
    expect(
      await tables.RecommendationEvents.where({ postId: post.id }).all()
    ).toHaveLength(0);
  });
  test(`${platform} retries only the deferred observation in a partial network receipt`, async () => {
    // Keep the retry inside the same UTC day used by the signal deduplicator.
    const noon = new Date();
    noon.setUTCHours(12, 0, 0, 0);
    setSystemTime(noon);
    const initial = await readNetworkPreferences(reader);
    const other = { id: crypto.randomUUID(), interests: [], name: "Other" };
    await saveNetworkPreferences(
      reader,
      {
        ...initial.preferences,
        profiles: [...initial.preferences.profiles, other],
      },
      initial.revision
    );
    const { preferences, revision } = await readNetworkPreferences(reader);
    const [blocked, healthy] = await Promise.all(
      preferences.profiles.map(async ({ id: profileId }) => {
        const prefix = `rec:network:v1:{${reader}:${profileId}}`;
        for (const suffix of ["signals", "time", "dedupe", "generation"]) {
          cacheKeys.add(`${prefix}:${suffix}`);
        }
        const postId = crypto.randomUUID();
        const token = await signNetworkObservation(reader, {
          authorId: author,
          hasImage: false,
          hasVideo: false,
          postId,
          profileId,
          publicContent: true,
          revision,
          source: "bluesky",
          topics: ["typescript"],
        });
        return { postId, token, key: `${prefix}:signals` };
      })
    );
    const receipts: unknown[] = [];
    const send = async (request: Request) => {
      const response = await learn(request);
      receipts.push(await response.clone().json());
      if (receipts.length === 2) {
        throw new Error("Lost the receipt after Redis recovered");
      }
      return response;
    };
    const web = createFeedbackDelivery(
      (path, init) => send(new Request(base + path, init)),
      () => true,
      () => {}
    );
    const mobile = createObservationQueue(
      async (body) => {
        const response = await send(
          new Request(`${base}/api/network/events`, {
            body: JSON.stringify(body),
            headers: {
              "content-type": "application/json",
              "x-asm-client": "mobile",
            },
            method: "POST",
          })
        );
        return response.json();
      },
      { now: () => Date.now(), schedule: () => () => {} }
    );
    const client = platform === "web" ? web : mobile;
    await client.setViewer(reader);
    function track({ postId, token }: typeof blocked, eventType: EventType) {
      const durationMs = eventType === "DWELL" ? 6000 : undefined;
      if (platform === "web") {
        web.push(reader, {
          postId,
          eventType,
          durationMs,
          eventId: crypto.randomUUID(),
          networkToken: token,
          networkSource: "bluesky",
        });
      } else {
        mobile.track(
          reader,
          { networkRecommendationToken: token },
          eventType,
          durationMs
        );
      }
    }
    await redis.set(blocked.key, "wrong-type", "EX", 60);
    track(blocked, "IMPRESSION");
    track(blocked, "DWELL");
    track(healthy, "DWELL");
    await client.flush();
    expect(receipts).toEqual([
      { accepted: 1, outcomes: ["ignored", "retry", "accepted"] },
    ]);
    expect(await redis.hlen(healthy.key)).toBe(1);
    await redis.del(blocked.key);
    setSystemTime(new Date(Date.now() + 5000));
    await client.flush();
    expect(receipts).toHaveLength(2);
    expect(receipts[1]).toEqual({ accepted: 1, outcomes: ["accepted"] });
    const stored = await redis.hgetall(blocked.key);
    setSystemTime(new Date(Date.now() + 15_000));
    await client.flush();
    await client.flush();
    expect(receipts).toHaveLength(3);
    expect(receipts[2]).toEqual({ accepted: 0, outcomes: ["unchanged"] });
    expect(await redis.hgetall(blocked.key)).toEqual(stored);
    expect(await redis.hlen(healthy.key)).toBe(1);
    expect(await redis.hlen(blocked.key)).toBe(1);
    expect(
      await tables.RecommendationEvents.where({ userId: reader }).all()
    ).toHaveLength(0);
  });
}
checkPlatform("web");
checkPlatform("mobile");
