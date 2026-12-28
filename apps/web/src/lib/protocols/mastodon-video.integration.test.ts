import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  cacheRedis,
  externalMediaSafetyInput,
  redis,
  closePrisma,
} from "@asm/db";
import {
  mastodonInventoryKey,
  mastodonPostSchema,
  mastodonAttachmentPath,
} from "@asm/protocols/discovery";

import { mastodonMediaCurrent } from "./mastodon-media-current";
import { clipResponse, classifiedMastodonClip } from "./mastodon-video";

afterAll(async () => {
  await closePrisma();
  cacheRedis.disconnect();
  redis.disconnect();
});

test("mobile range reads stay inside the approved derivative", async () => {
  const bytes = Buffer.from("0123456789");
  const range = clipResponse(bytes, "bytes=2-4");
  expect(range.status).toBe(206);
  expect(range.headers.get("content-range")).toBe("bytes 2-4/10");
  expect(range.headers.get("cache-control")).toContain("no-store");
  expect(await range.text()).toBe("234");
  expect(await clipResponse(bytes, "bytes=-3").text()).toBe("789");
  expect(await clipResponse(bytes, "bytes=7-").text()).toBe("789");
  expect(clipResponse(bytes, null).status).toBe(200);
  for (const invalid of [
    "bytes=-",
    "bytes=12-",
    "bytes=4-2",
    "bytes=0-2,4-5",
  ]) {
    expect(clipResponse(bytes, invalid).status).toBe(416);
  }
});

test("playback enforces the safe verdict, origin and content digest", async () => {
  const now = new Date().toISOString();
  const actor = "https://mastodon.social/users/team";
  const id = `${actor}/statuses/123`;
  const author = {
    id: actor,
    source: "mastodon",
    handle: "team@mastodon.social",
    url: "https://mastodon.social/@team",
    displayName: "Team",
    labels: [],
    upstreamCounts: {},
  };
  const post = mastodonPostSchema.parse({
    id,
    author,
    source: "mastodon",
    url: `${author.url}/123`,
    text: "Clip",
    segments: [{ text: "Clip" }],
    labels: [],
    tags: [],
    languages: [],
    createdAt: now,
    indexedAt: now,
    revision: now,
    countersObservedAt: Date.now(),
    upstreamCounts: { likes: 1, reposts: 0, replies: 0, quotes: 0 },
    media: [
      {
        url: mastodonAttachmentPath(id, now, 0),
        alt: "",
        type: "video",
        width: 100,
        height: 100,
      },
    ],
  });
  const { key } = externalMediaSafetyInput(post);
  const source =
    "https://files.mastodon.social/media_attachments/files/111/222/333/original/test.mp4";
  const bytes = Buffer.from("approved");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const prefix = `${key}:clip`;
  try {
    await cacheRedis.set(prefix, bytes, "EX", 60);
    await cacheRedis.set(
      `${prefix}:manifest`,
      JSON.stringify({ source, digest, poster: digest }),
      "EX",
      60
    );
    expect(await classifiedMastodonClip(post, source, false)).toBeNull();
    await cacheRedis.set(key, "safe", "EX", 60);
    expect(await classifiedMastodonClip(post, source, false)).toEqual(bytes);
    expect(await classifiedMastodonClip(post, `${source}x`, false)).toBeNull();
    await cacheRedis.set(prefix, "corrupt", "EX", 60);
    expect(await classifiedMastodonClip(post, source, false)).toBeNull();
  } finally {
    await cacheRedis.del(key, prefix, `${prefix}:manifest`);
  }
});

test("late withdrawal, edit or actor denial wins before any media response", async () => {
  const actor = "https://mastodon.social/users/fixture";
  const post = {
    id: `${actor}/statuses/9249911`,
    revision: new Date().toISOString(),
  };
  const version = `${mastodonInventoryKey}:revision:9249911`;
  const denied = `${mastodonInventoryKey}:withdrawn:9249911`;
  const restricted = `${mastodonInventoryKey}:restricted:${actor}`;
  try {
    expect(await mastodonMediaCurrent(actor, post)).toBe(false);
    await redis.set(version, Date.parse(post.revision));
    expect(await mastodonMediaCurrent(actor, post)).toBe(true);
    await redis.incr(version);
    expect(await mastodonMediaCurrent(actor, post)).toBe(false);
    await redis.set(version, Date.parse(post.revision));
    await redis.set(denied, "1");
    expect(await mastodonMediaCurrent(actor, post)).toBe(false);
    await redis.del(denied);
    await redis.set(restricted, "1");
    expect(await mastodonMediaCurrent(actor, post)).toBe(false);
    expect(await mastodonMediaCurrent(actor)).toBe(false);
  } finally {
    await redis.del(version, denied, restricted);
  }
});
