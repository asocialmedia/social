import { afterAll, afterEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  createSubscriberConnection,
  readNetworkPreferences,
  redis,
  saveNetworkPreferences,
  setExternalFollow,
} from "@asm/db";
import {
  abortable,
  DISCOVERY_WATCH_CHANNEL,
  FEED_EVENTS_CHANNEL,
} from "@asm/protocols/discovery";

import {
  mastodonSyncKey,
  notifyMastodonChange,
} from "@/lib/protocols/mastodon-sync";
import { setAdultBirthday } from "@/lib/test-support/adult-viewer";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Protocols stream tests");
let viewer: string | null = null;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

afterEach(async () => {
  viewer = null;
  await users.clean();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function open(signal: AbortSignal) {
  const client = crypto.randomUUID().replaceAll("-", "");
  return GET(
    new Request("http://localhost/api/protocols/stream?locale=en", {
      headers: {
        "cf-connecting-ip": `2001:db8:${client.slice(0, 4)}:${client.slice(4, 8)}::1`,
      },
      signal,
    })
  );
}

function feedReader(response: Response) {
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("Missing feed stream");
  }
  return reader;
}

async function expectUnsubscribed() {
  const deadline = Date.now() + 2500;
  let subscribers = Number.NaN;
  while (Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- wait for the hub's unsubscribe command
    const counts = await redis.pubsub("NUMSUB", FEED_EVENTS_CHANNEL);
    subscribers = Number(counts[1]);
    if (subscribers === 0) {
      return;
    }
    // oxlint-disable-next-line no-await-in-loop -- avoid a busy poll
    await Bun.sleep(20);
  }
  expect(subscribers).toBe(0);
}

test("guest streams coalesce public hints and drop malformed, private and other-language hints", async () => {
  const controller = new AbortController();
  const response = await open(controller.signal);
  const reader = feedReader(response);
  try {
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toContain('"source":"connected"');
    const next = reader.read();
    const publish = redis.pipeline();
    publish.publish(FEED_EVENTS_CHANNEL, "invalid JSON");
    publish.publish(
      FEED_EVENTS_CHANNEL,
      JSON.stringify({
        source: "bluesky-following",
        viewerId: "private-viewer",
      })
    );
    publish.publish(
      FEED_EVENTS_CHANNEL,
      JSON.stringify({ locale: "es", source: "bluesky" })
    );
    for (let count = 0; count < 1000; count += 1) {
      publish.publish(FEED_EVENTS_CHANNEL, JSON.stringify({ source: "asm" }));
    }
    await publish.exec();
    const { value: frame } = await next;
    expect(new TextDecoder().decode(frame)).toBe(
      'event: feed\ndata: {"source":"asm"}\n\n'
    );
  } finally {
    controller.abort();
    await reader.cancel();
  }
  await expectUnsubscribed();
});

test("aborting a stream immediately releases its subscription", async () => {
  const controller = new AbortController();
  const response = await open(controller.signal);
  controller.abort();
  await response.body?.cancel();
  await expectUnsubscribed();
});

test("only authenticated opt-in sessions renew explicit discovery pools", async () => {
  const account = await users.create();
  await setAdultBirthday(account);
  const { preferences, revision } = await readNetworkPreferences(account);
  await saveNetworkPreferences(
    account,
    { ...preferences, showExplicitContent: true },
    revision
  );
  const subscriber = createSubscriberConnection();
  const watches: unknown[] = [];
  const received = Promise.withResolvers<boolean>();
  subscriber.on("message", (_channel, message) => {
    watches.push(JSON.parse(message));
    if (watches.length === 2) {
      received.resolve(true);
    }
  });
  try {
    await subscriber.subscribe(DISCOVERY_WATCH_CHANNEL);
    for (const user of [null, account]) {
      viewer = user;
      const controller = new AbortController();
      // oxlint-disable-next-line no-await-in-loop -- consume each stream before opening another
      const response = await open(controller.signal);
      const reader = feedReader(response);
      try {
        // oxlint-disable-next-line no-await-in-loop -- the greeting follows publication
        const greeting = await reader.read();
        expect(new TextDecoder().decode(greeting.value)).toContain(
          '"source":"connected"'
        );
      } finally {
        controller.abort();
        // oxlint-disable-next-line no-await-in-loop -- close the stream before moving on
        await reader.cancel();
      }
    }
    await abortable(received.promise, AbortSignal.timeout(2500));
    expect(watches).toEqual([
      { explicit: false, locale: "en", renew: true, topics: [] },
      { explicit: true, locale: "en", renew: true, topics: [] },
    ]);
  } finally {
    subscriber.disconnect();
  }
});

test("followed-author hints stay viewer scoped and do not expose graph metadata", async () => {
  const account = await users.create();
  viewer = account;
  const did = `did:web:${crypto.randomUUID()}.test`;
  await setExternalFollow(account, did, true, {
    displayName: "Followed account",
    handle: "followed.test",
    id: did,
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: `https://bsky.app/profile/${did}`,
  });
  const controller = new AbortController();
  const response = await open(controller.signal);
  const reader = feedReader(response);
  try {
    await reader.read();
    const pending = reader.read();
    const publish = redis.pipeline();
    publish.publish(
      FEED_EVENTS_CHANNEL,
      JSON.stringify({
        mode: "latest",
        source: "bluesky-following",
        viewerId: "someone-else",
      })
    );
    publish.publish(
      FEED_EVENTS_CHANNEL,
      JSON.stringify({
        authorIds: ["did:web:unfollowed.test"],
        locale: "en",
        source: "bluesky-following",
      })
    );
    publish.publish(
      FEED_EVENTS_CHANNEL,
      JSON.stringify({ authorIds: [did], source: "bluesky-following" })
    );
    await publish.exec();
    const { value } = await pending;
    expect(new TextDecoder().decode(value)).toBe(
      'event: feed\ndata: {"source":"bluesky-following"}\n\n'
    );
  } finally {
    controller.abort();
    await reader.cancel();
    await setExternalFollow(account, did, false);
  }
});

test("external state sync is private, monotonic and replayed after a disconnected write", async () => {
  const account = await users.create();
  viewer = account;
  const controller = new AbortController();
  const reader = feedReader(await open(controller.signal));
  const key = mastodonSyncKey(account);
  const other = await users.create();
  try {
    await reader.read();
    await notifyMastodonChange(other);
    await notifyMastodonChange(account);
    const first = Number(await redis.get(key));
    expect(first).toBeGreaterThan(0);
    const readVersion = async (stream: typeof reader) => {
      const frame = await abortable(stream.read(), AbortSignal.timeout(2500));
      const event = new TextDecoder().decode(frame.value);
      expect(event).toStartWith("event: feed");
      return JSON.parse(event.split("data: ")[1] ?? "null");
    };
    expect(await readVersion(reader)).toEqual({
      source: "external-state",
      revision: first,
    });
    controller.abort();
    await reader.cancel();
    await notifyMastodonChange(account);
    const revision = Number(await redis.get(key));
    expect(revision).toBeGreaterThan(first);
    const reconnect = new AbortController();
    const next = feedReader(await open(reconnect.signal));
    try {
      await next.read();
      expect(await readVersion(next)).toEqual({
        source: "external-state",
        revision,
      });
    } finally {
      reconnect.abort();
      await next.cancel();
    }
  } finally {
    controller.abort();
    await reader.cancel();
    await redis.del(key, mastodonSyncKey(other));
  }
});
