import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import { createHash } from "node:crypto";

import { closePrisma, readNetworkPreferences, redis } from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import { signNetworkObservation } from "@/lib/recommendations/network-observation";
import { readServedIds, servedSetKey } from "@/lib/recommendations/served-set";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Network preferences and event tests");
let reader: string;
let viewer: string | null;
const post = crypto.randomUUID();
const topics = [`tech${post.slice(0, 8)}`, `politics${post.slice(0, 8)}`];
const topicKey = (topic: string) =>
  `rec:topic-taxonomy:v4:browse:${createHash("sha256").update(topic).digest("hex")}`;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
// Direct route invocations have no Next request scope. Run the actual
// post-response work after the write returns, before disposing its viewer.
const deferred: (() => Promise<void>)[] = [];
const nextServer = await import("next/server");
mock.module("next/server", () => ({
  ...nextServer,
  after: (task: () => Promise<void>) => {
    deferred.push(task);
  },
}));

async function runDeferredWrite() {
  const tasks = deferred.splice(0);
  expect(tasks).toHaveLength(1);
  await Promise.all(tasks.map((task) => task()));
}

const {
  DELETE: reset,
  GET: settings,
  PUT: save,
} = await import("./preferences/route");
const { POST: learn } = await import("./events/route");

beforeEach(async () => {
  reader = await users.create();
  viewer = reader;
});
afterEach(async () => {
  deferred.length = 0;
  const { preferences } = await readNetworkPreferences(reader);
  const signals = signalPrefix();
  const current = preferences.profiles[0]?.activityResetAt;
  const rate = ["network-learning", "network-preferences"].flatMap(rateKeys);
  const suffixes = ["signals", "time", "dedupe"];
  await redis.del(
    ...rate,
    ...suffixes.map((key) => `${signals}:${key}`),
    ...suffixes.map((key) => `${signals}:reset:${current}:${key}`),
    `${signals}:generation`,
    suggestionKey(),
    ...topics.map(topicKey)
  );
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function rateKeys(bucket: string) {
  const minute = Math.floor(Date.now() / 60_000);
  return [minute - 1, minute, minute + 1].map(
    (window) => `ratelimit:${bucket}:${reader}:${window}`
  );
}
const suggestionKey = () => `rec:suggestions:version:${reader}`;
const signalPrefix = () => `rec:network:v1:{${reader}:default}`;

function call(
  handler: typeof learn,
  body: unknown,
  headers: Record<string, string> = {}
) {
  let method = "POST";
  if (handler === save) {
    method = "PUT";
  }
  if (handler === reset) {
    method = "DELETE";
  }
  const path = handler === learn ? "events" : "preferences";
  return handler(
    new Request(`http://localhost/api/network/${path}`, {
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json", ...headers },
      method,
    })
  );
}

function token(revision: number, audience = reader, profileId = "default") {
  return signNetworkObservation(audience, {
    authorId: "example-author",
    hasImage: true,
    hasVideo: false,
    postId: post,
    profileId,
    publicContent: false,
    revision,
    source: "asm",
    topics: ["typescript"],
  });
}

function event(eventType: string, networkToken: string, durationMs?: number) {
  return { durationMs, eventType, networkToken };
}

async function kinds() {
  const signals = await redis.hvals(`${signalPrefix()}:signals`);
  return signals.map((signal) => JSON.parse(signal).kind).toSorted();
}

test("requires a signed-in reader for settings, writes, reset and learning", async () => {
  viewer = null;
  const results = await Promise.all([
    settings(),
    call(save, {}),
    call(reset, {}),
    call(learn, {}),
  ]);
  expect(results.map(({ status }) => status)).toEqual([401, 401, 401, 401]);
});

test("checks origin, bounds bodies and rejects malformed preferences and events", async () => {
  const crossSite = {
    origin: "https://evil.test",
    "sec-fetch-site": "cross-site",
  };
  const results = await Promise.all([
    call(save, {}, crossSite),
    call(reset, {}, crossSite),
    call(learn, {}, crossSite),
    call(save, "a".repeat(33_000)),
    call(reset, "a".repeat(1025)),
    call(save, "not json"),
    call(save, { preferences: { invalid: true }, revision: 1 }),
    call(reset, { profileId: "default", revision: -1 }),
    call(reset, { profileId: "default", revision: 1, userId: "other" }),
    call(learn, { events: [] }),
  ]);
  expect(results.map(({ status }) => status)).toEqual([
    403, 403, 403, 413, 413, 400, 400, 400, 400, 400,
  ]);
  expect(await kinds()).toEqual([]);
  expect(await redis.exists(suggestionKey())).toBe(0);
});

test("enforces the actual Redis mutation quotas", async () => {
  await Promise.all(
    ["network-learning", "network-preferences"].flatMap((bucket) =>
      rateKeys(bucket).map((key) => redis.set(key, "120", "EX", 65))
    )
  );
  const responses = await Promise.all([
    call(save, {}),
    call(reset, {}),
    call(learn, {}),
  ]);
  expect(responses.map(({ status }) => status)).toEqual([429, 429, 429]);
});

test("reads and updates persisted preferences, invalidates discovery and rejects stale revisions", async () => {
  const initial = await settings();
  expect(initial.status).toBe(200);
  expect(initial.headers.get("cache-control")).toBe("private, no-store");
  const { revision } = await initial.json();
  const prior = await readNetworkPreferences(reader);
  expect(revision).toBe(prior.revision);
  const preferences = defaultNetworkPreferences();
  preferences.avoidedTopics = [topics[1]];
  preferences.profiles[0].interests = [topics[0]];
  await Promise.all(
    topics.map((parent) =>
      redis.set(
        topicKey(parent),
        JSON.stringify({ aliases: [], items: [], parent, partial: false })
      )
    )
  );
  await redis.set(suggestionKey(), "old-version");
  const updated = await call(save, { preferences, revision });
  expect(updated.status).toBe(200);
  await runDeferredWrite();
  expect(await updated.json()).toMatchObject({
    preferences,
    revision: revision + 1,
  });
  expect(await readNetworkPreferences(reader)).toMatchObject({
    preferences,
    revision: revision + 1,
  });
  expect(await redis.get(suggestionKey())).not.toBe("old-version");
  const stale = await call(save, {
    preferences: defaultNetworkPreferences(),
    revision,
  });
  expect(stale.status).toBe(409);
  expect(deferred).toHaveLength(0);
  expect(await readNetworkPreferences(reader)).toMatchObject({
    preferences,
    revision: revision + 1,
  });
});

test("clears the selected profile's Redis signals only at its current PostgreSQL revision", async () => {
  const { revision } = await readNetworkPreferences(reader);
  const accepted = await call(learn, {
    events: [event("DWELL", await token(revision), 6500)],
  });
  expect(await accepted.json()).toEqual({ accepted: 1 });
  expect(await kinds()).toEqual(["dwell"]);

  const unknown = await call(reset, { profileId: "missing", revision });
  expect(unknown.status).toBe(409);
  const stale = await call(reset, {
    profileId: "default",
    revision: revision + 1,
  });
  expect(stale.status).toBe(409);
  expect(deferred).toHaveLength(0);
  expect(await kinds()).toEqual(["dwell"]);
  const cleared = await call(reset, { profileId: "default", revision });
  expect(cleared.status).toBe(200);
  await runDeferredWrite();
  expect(cleared.headers.get("cache-control")).toBe("private, no-store");
  const state = await readNetworkPreferences(reader);
  expect(state.revision).toBe(revision + 1);
  expect(await redis.get(`${signalPrefix()}:generation`)).toBe(
    String(state.preferences.profiles[0].activityResetAt)
  );
  expect(await kinds()).toEqual([]);
});

test("records valid signed events, ignores short dwell and removes persisted negative signals", async () => {
  const { revision } = await readNetworkPreferences(reader);
  const receipt = await token(revision);
  const observed = await call(learn, {
    events: [
      event("DWELL", receipt, 3000),
      event("DWELL", receipt, 6000),
      event("VOTE", receipt),
      event("DOWNVOTE", receipt),
      event("NOT_INTERESTED", receipt),
    ],
  });
  expect(observed.status).toBe(200);
  expect(await observed.json()).toEqual({ accepted: 4 });
  expect(await kinds()).toEqual([
    "amplify",
    "downvote",
    "dwell",
    "notInterested",
  ]);
  const removed = await call(learn, {
    events: [
      event("REMOVE_DOWNVOTE", receipt),
      event("REMOVE_NOT_INTERESTED", receipt),
    ],
  });
  expect(await removed.json()).toEqual({ accepted: 2 });
  expect(await kinds()).toEqual(["amplify", "dwell"]);
});

test("rejects forged, cross-account, stale and unknown-profile receipts", async () => {
  const { revision } = await readNetworkPreferences(reader);
  const anotherUser = await users.create();
  const [wrongUser, stale, unknownProfile] = await Promise.all([
    token(revision, anotherUser),
    token(revision + 1),
    token(revision, reader, "unknown"),
  ]);
  const response = await call(learn, {
    events: [
      event("VOTE", "malformed"),
      event("VOTE", wrongUser),
      event("VOTE", stale),
      event("VOTE", unknownProfile),
    ],
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ accepted: 0 });
  expect(await kinds()).toEqual([]);
});

async function acknowledgeDelivery(networkToken: string) {
  const response = await call(learn, {
    events: [event("FEED_DELIVERED", networkToken)],
  });
  return response.json();
}

test("accepted probe receipts only update the signed viewer and surface history", async () => {
  const { revision } = await readNetworkPreferences(reader);
  const historySurface = "bluesky:home:all:default";
  const receipt = await signNetworkObservation(reader, {
    authorId: "example-author",
    hasImage: false,
    hasVideo: false,
    historySurface,
    postId: post,
    profileId: "default",
    publicContent: true,
    revision,
    source: "bluesky",
    topics: [],
  });
  try {
    expect(await readServedIds(reader, historySurface)).toEqual([]);
    expect(await acknowledgeDelivery(await token(revision))).toEqual({
      accepted: 0,
    });
    // The reader leaves the badge unopened past the learning window.
    setSystemTime(new Date(Date.now() + 20 * 60_000));
    try {
      const vote = await call(learn, { events: [event("VOTE", receipt)] });
      expect(await vote.json()).toEqual({ accepted: 0 });
      expect(await acknowledgeDelivery(receipt)).toEqual({ accepted: 1 });
    } finally {
      await redis.del(...rateKeys("network-learning"));
      setSystemTime();
    }
    expect(await readServedIds(reader, historySurface)).toEqual([post]);
    expect(await readServedIds(reader, "bluesky:explore:all:default")).toEqual(
      []
    );
    expect(await kinds()).toEqual([]);
    viewer = await users.create();
    expect(await acknowledgeDelivery(receipt)).toEqual({ accepted: 0 });
  } finally {
    await redis.del(servedSetKey(reader, historySurface));
  }
});

test("an ordered acknowledgement never learns from an impression or a mismatched reader", async () => {
  const { revision } = await readNetworkPreferences(reader);
  const signed = await token(revision);
  const events = [
    event("IMPRESSION", signed),
    event("DWELL", signed, 6000),
    event("VOTE", "invalid"),
  ];
  const request = { events, viewerId: reader, receiptVersion: 1 };
  const mismatch = await call(learn, { ...request, viewerId: "other" });
  expect(mismatch.status).toBe(409);
  expect(await kinds()).toEqual([]);
  const first = await call(learn, request);
  expect(await first.json()).toEqual({
    accepted: 1,
    outcomes: ["ignored", "accepted", "ignored"],
  });
  const retry = await call(learn, request);
  expect(await retry.json()).toEqual({
    accepted: 0,
    outcomes: ["ignored", "unchanged", "ignored"],
  });
  expect(await kinds()).toEqual(["dwell"]);
});

test("a removal cannot overtake an add within a batch", async () => {
  const { revision } = await readNetworkPreferences(reader);
  const signed = await token(revision);
  const request = {
    receiptVersion: 1,
    events: [
      event("DOWNVOTE", signed),
      event("REMOVE_DOWNVOTE", signed),
      event("VOTE", signed),
    ],
  };
  const response = await call(learn, request);
  expect(await response.json()).toEqual({
    accepted: 3,
    outcomes: ["accepted", "accepted", "accepted"],
  });
  expect(await kinds()).toEqual(["amplify"]);
});

test("a failed signal write can be retried after repair and a lost receipt", async () => {
  const { revision } = await readNetworkPreferences(reader);
  const signed = await token(revision);
  const request = {
    receiptVersion: 1,
    events: [event("DWELL", signed, 6000)],
  };
  const key = `${signalPrefix()}:signals`;
  await redis.set(key, "wrong-type", "EX", 60);
  try {
    const failed = await call(learn, request);
    expect(await failed.json()).toEqual({
      accepted: 0,
      outcomes: ["retry"],
    });
  } finally {
    await redis.del(key);
  }
  const recovered = await call(learn, request);
  expect(await recovered.json()).toEqual({
    accepted: 1,
    outcomes: ["accepted"],
  });
  const replayed = await call(learn, request);
  expect(await replayed.json()).toEqual({
    accepted: 0,
    outcomes: ["unchanged"],
  });
  expect(await kinds()).toEqual(["dwell"]);
});

test("storage failure defers affected work and its undo, preserving old clients", async () => {
  const { revision } = await readNetworkPreferences(reader);
  const signed = await token(revision);
  const events = [
    event("DOWNVOTE", signed),
    event("REMOVE_DOWNVOTE", signed),
    event("VOTE", "invalid"),
  ];
  const key = `${signalPrefix()}:signals`;
  await redis.set(key, "wrong-type", "EX", 60);
  try {
    const response = await call(learn, { receiptVersion: 1, events });
    expect(await response.json()).toEqual({
      accepted: 0,
      outcomes: ["retry", "retry", "ignored"],
    });
    const legacy = await call(learn, { events });
    expect(legacy.status).toBe(503);
  } finally {
    await redis.del(key);
  }
});
