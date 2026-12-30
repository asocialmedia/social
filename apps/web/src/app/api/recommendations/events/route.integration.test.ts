import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  getNetworkPersona,
  readNetworkPreferences,
  saveNetworkPreferences,
  consumeRateLimit,
  prisma,
  rawQuery,
  redis,
  resolveLastRankingContext,
} from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run recommendation events integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let fixtureViewer: string;
let postId: string;
const bucket = "recommendation-events";
const cacheKeys: string[] = [];
const rateKey = (id: string) => {
  const window = Math.floor(Date.now() / 1000 / 60);
  return `ratelimit:${bucket}:user:${id}:${window}`;
};

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { DELETE, POST } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

function call(body: unknown) {
  return POST(
    new Request("http://localhost/api/recommendations/events", {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
  );
}

beforeEach(async () => {
  viewer = `events-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  await createUser(viewer);
  const post = await tables.Posts.create({ content: "Ranked", userId: viewer });
  postId = post.id;
});

afterEach(async () => {
  await redis.del(rateKey(fixtureViewer));
  if (cacheKeys.length > 0) {
    await redis.del(...cacheKeys.splice(0));
  }
  await tables.RecommendationEvents.where((row) =>
    row.userId.in([fixtureViewer])
  ).deleteAndCount();
  await tables.Posts.where({ id: postId }).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer])
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires an authenticated viewer", async () => {
  viewer = null;
  const response = await call({ events: [] });
  expect(response.status).toBe(401);
});

test("persists an impression via real upsert and dedupes repeats", async () => {
  const impression = { eventType: "IMPRESSION", postId };
  const body = { events: [impression, impression] };
  const first = await call(body);
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ accepted: 2 });
  const second = await call(body);
  expect(await second.json()).toEqual({ accepted: 2 });
  const stored = await tables.RecommendationEvents.where({
    userId: fixtureViewer,
  }).all();
  expect(stored).toMatchObject([
    {
      dedupeKey: expect.stringMatching(
        new RegExp(
          `^impression:${fixtureViewer}:${postId}:\\d{4}-\\d{2}-\\d{2}$`
        )
      ),
      durationMs: null,
      eventType: "IMPRESSION",
      postId,
      sessionId: null,
      userId: fixtureViewer,
      value: null,
    },
  ]);
});

test("the For You persona sees attributed impressions only within the selected profile revision", async () => {
  const profileId = crypto.randomUUID();
  const current = await readNetworkPreferences(fixtureViewer);
  await saveNetworkPreferences(
    fixtureViewer,
    {
      ...current.preferences,
      profiles: [
        ...current.preferences.profiles,
        { id: profileId, name: "Work", interests: [] },
      ],
    },
    current.revision
  );
  const { revision } = await readNetworkPreferences(fixtureViewer);
  const requestId = crypto.randomUUID();
  const exposure = `rec:exposure:v1:${fixtureViewer}:${requestId}`;
  cacheKeys.push(exposure, `rec:last-impression:v1:${fixtureViewer}:${postId}`);
  await redis.hset(
    exposure,
    postId,
    JSON.stringify({
      requestId,
      networkScope: `${profileId}:${revision}`,
      experiment: "session-v1",
      variant: "session",
      rankerVersion: "heuristic-v4",
      sources: ["semantic"],
      position: 0,
    })
  );
  const response = await call({
    events: [{ eventType: "IMPRESSION", postId, requestId }],
  });
  expect(response.ok).toBe(true);
  const previous = process.env.ASM_FEED_FATIGUE;
  const percent = process.env.RECOMMENDATION_EXPERIMENT_PERCENT;
  try {
    process.env.ASM_FEED_FATIGUE = "1";
    process.env.RECOMMENDATION_EXPERIMENT_PERCENT = "100";
    const persona = await getNetworkPersona(fixtureViewer, profileId);
    expect(persona.profile.sessionExposure?.authors[fixtureViewer]).toBe(1);
    const other = await getNetworkPersona(fixtureViewer, "default");
    expect(
      other.profile.sessionExposure?.authors[fixtureViewer]
    ).toBeUndefined();
  } finally {
    if (previous === undefined) {
      delete process.env.ASM_FEED_FATIGUE;
    } else {
      process.env.ASM_FEED_FATIGUE = previous;
    }
    if (percent === undefined) {
      delete process.env.RECOMMENDATION_EXPERIMENT_PERCENT;
    } else {
      process.env.RECOMMENDATION_EXPERIMENT_PERCENT = percent;
    }
  }
});

test("stores only server-issued ranking context and dedupes attributed retries", async () => {
  const requestId = crypto.randomUUID();
  const context = {
    contentKind: "post",
    experiment: "balanced-v1",
    position: 3,
    rankerVersion: "v3",
    requestId,
    sources: ["semantic"],
    variant: "control",
  };
  const exposure = `rec:exposure:v1:${fixtureViewer}:${requestId}`;
  cacheKeys.push(exposure, `rec:last-impression:v1:${fixtureViewer}:${postId}`);
  await redis.hset(exposure, postId, JSON.stringify(context));
  const body = {
    events: [
      {
        eventType: "IMPRESSION",
        postId,
        rankingContext: { variant: "forged" },
        requestId,
      },
      {
        durationMs: 999_999_999,
        eventId: "retry-test",
        eventType: "DWELL",
        position: 999,
        postId,
        requestId,
      },
    ],
  };
  const attempts = await Promise.all([call(body), call(body)]);
  for (const attempt of attempts) {
    expect(attempt.status).toBe(200);
  }
  const stored = await tables.RecommendationEvents.where({
    userId: fixtureViewer,
  })
    .orderBy((event) => event.eventType.asc())
    .all();
  expect(stored).toMatchObject([
    {
      dedupeKey: `event:${fixtureViewer}:${postId}:${requestId}:retry-test`,
      durationMs: 1_800_000,
      eventType: "DWELL",
      rankingContext: context,
    },
    {
      dedupeKey: `impression:${fixtureViewer}:${postId}:${requestId}`,
      eventType: "IMPRESSION",
      rankingContext: context,
    },
  ]);
  expect(await resolveLastRankingContext(fixtureViewer, postId)).toEqual(
    context
  );
});

test("a lost reply followed by exposure eviction preserves only the committed impression and dwell", async () => {
  const requestId = crypto.randomUUID();
  const exposure = `rec:exposure:v1:${fixtureViewer}:${requestId}`;
  const last = `rec:last-impression:v1:${fixtureViewer}:${postId}`;
  const context = {
    requestId,
    position: 7,
    rankerVersion: "v3",
    experiment: "balanced-v1",
    variant: "control",
    sources: ["snapshot"],
  };
  cacheKeys.push(exposure, last);
  await redis.hset(exposure, postId, JSON.stringify(context));
  const events = [
    { eventType: "IMPRESSION", postId, requestId },
    {
      eventType: "DWELL",
      durationMs: 6000,
      eventId: "stable",
      postId,
      requestId,
    },
  ];
  const first = await call({ events });
  expect(first.status).toBe(200);
  await redis.del(exposure, last);
  const retries = await Promise.all([call({ events }), call({ events })]);
  expect(await Promise.all(retries.map((response) => response.json()))).toEqual(
    [{ accepted: 2 }, { accepted: 2 }]
  );
  const rows = await tables.RecommendationEvents.where({
    userId: fixtureViewer,
  }).all();
  expect(rows).toHaveLength(2);
  expect(rows.map((row) => row.rankingContext)).toEqual([context, context]);
  expect(await resolveLastRankingContext(fixtureViewer, postId)).toBeNull();

  const distinct = await call({
    events: [
      { ...events[1], eventId: "different" },
      { ...events[0], requestId: crypto.randomUUID() },
    ],
  });
  expect(await distinct.json()).toEqual({ accepted: 2 });
  const allRows = await tables.RecommendationEvents.where({
    userId: fixtureViewer,
  }).all();
  expect(allRows).toHaveLength(4);
  expect(allRows.filter((row) => !row.rankingContext)).toHaveLength(2);
});

test("ignores forged attribution for an unserved request", async () => {
  const response = await call({
    events: [
      {
        eventType: "IMPRESSION",
        postId,
        rankingContext: { variant: "forged" },
        requestId: crypto.randomUUID(),
      },
    ],
  });
  expect(response.status).toBe(200);
  const stored = await tables.RecommendationEvents.where({
    userId: fixtureViewer,
  }).first();
  expect(stored?.rankingContext).toBeNull();
  expect(await resolveLastRankingContext(fixtureViewer, postId)).toBeNull();
});

test("rejects malformed events without writing any row", async () => {
  const response = await call({ events: [{ eventType: "UNKNOWN", postId }] });
  expect(response.status).toBe(400);
  expect(
    await tables.RecommendationEvents.where({ userId: fixtureViewer }).all()
  ).toEqual([]);
});

test("drops events for deleted posts without failing the batch", async () => {
  const response = await call({
    events: [{ eventType: "IMPRESSION", postId: crypto.randomUUID() }],
  });
  expect(await response.json()).toEqual({ accepted: 0 });
});

test("accepts each surviving event once when a post is deleted between the existence check and insert", async () => {
  const { id: deletedId } = await tables.Posts.create({
    content: "Deleted",
    userId: fixtureViewer,
  });
  const sql = await Bun.file(
    `${import.meta.dir}/fixtures/event-waiting-on-delete.sql`
  ).text();
  const race = await prisma.transaction(async (deleting) => {
    await deleting.orm.public.Posts.where({ id: deletedId }).deleteFirst();
    const pending = call({
      events: [
        { eventType: "VIEW_START", postId: deletedId },
        { eventType: "VIEW_START", postId },
      ],
    }).catch((error: unknown) => error);
    let blocked = false;
    const deadline = Date.now() + 5000;
    while (!blocked && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop -- let the insert reach its foreign-key check
      const { rows } = await rawQuery<{ blocked: boolean }>(
        sql,
        [],
        { blocked: "pg/bool@1" },
        deleting
      );
      blocked = rows.some((row) => row.blocked);
      if (!blocked) {
        // oxlint-disable-next-line no-await-in-loop -- avoid a busy poll
        await Bun.sleep(20);
      }
    }
    return { blocked, pending };
  });
  expect(race.blocked).toBe(true);
  const result = await race.pending;
  if (!(result instanceof Response)) {
    throw result;
  }
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ accepted: 1 });
  expect(
    await tables.RecommendationEvents.where({ userId: fixtureViewer }).all()
  ).toMatchObject([{ eventType: "VIEW_START", postId, userId: fixtureViewer }]);
});

test("429s a saturated account from real Redis", async () => {
  const id = viewer as string;
  for (let i = 0; i < 120; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket,
      identifier: `user:${id}`,
      limit: 120,
      windowSeconds: 60,
    });
  }
  const response = await call({
    events: [{ eventType: "IMPRESSION", postId }],
  });
  expect(response.status).toBe(429);
});

const reset = (origin: string) =>
  DELETE(
    new Request("http://localhost/api/recommendations/events", {
      method: "DELETE",
      headers: { origin },
    })
  );

test("clearing viewing activity preserves other users and explicit dismissals", async () => {
  const other = crypto.randomUUID();
  await createUser(other);
  try {
    await tables.RecommendationEvents.create({
      userId: other,
      postId,
      eventType: "DWELL",
    });
    await tables.RecommendationEvents.create({
      userId: fixtureViewer,
      postId,
      eventType: "DWELL",
    });
    await tables.RecommendationEvents.create({
      userId: fixtureViewer,
      postId,
      eventType: "NOT_INTERESTED",
    });
    expect(await reset("https://other.invalid")).toMatchObject({ status: 403 });
    viewer = null;
    expect(await reset("http://localhost")).toMatchObject({ status: 401 });
    viewer = fixtureViewer;
    expect(await reset("http://localhost")).toMatchObject({ status: 204 });
    expect(
      await tables.RecommendationEvents.select("userId", "eventType")
        .where({ postId })
        .all()
    ).toEqual(
      expect.arrayContaining([
        { userId: other, eventType: "DWELL" },
        { userId: viewer, eventType: "NOT_INTERESTED" },
      ])
    );
    expect(
      await tables.RecommendationEvents.where({
        userId: viewer,
        eventType: "DWELL",
      }).all()
    ).toEqual([]);
  } finally {
    await tables.Users.where({ id: other }).deleteAndCount();
  }
});

test("an expected reader mismatch rejects the complete batch before writes", async () => {
  const response = await call({
    viewerId: "stale-reader",
    events: [{ postId, eventType: "IMPRESSION" }],
  });
  expect(response.status).toBe(409);
  expect(
    await tables.RecommendationEvents.where({ userId: fixtureViewer }).all()
  ).toEqual([]);
});

test("concurrent retries without ranking context preserve each distinct dwell once", async () => {
  const event = {
    eventType: "DWELL",
    eventId: "dwell-one",
    durationMs: 6000,
    postId,
  };
  const batch = { events: [event], viewerId: fixtureViewer };
  const responses = await Promise.all([call(batch), call(batch)]);
  expect(responses.map((response) => response.status)).toEqual([200, 200]);
  await call({ events: [{ ...event, eventId: "dwell-two" }] });
  const rows = await tables.RecommendationEvents.where({
    userId: fixtureViewer,
  }).all();
  expect(rows).toHaveLength(2);
  expect(rows.every((row) => !row.rankingContext)).toBe(true);
});
