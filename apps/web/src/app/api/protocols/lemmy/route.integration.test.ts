import { afterAll, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import { redis, cacheRedis, mediaSafetyInput } from "@asm/db";
import type {
  LemmyDirectory,
  LemmyDiscussion,
  LemmyFeed,
} from "@asm/protocols/contracts";
import sharp from "sharp";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Use the isolated integration database and Redis.");
}

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve(null),
}));
const image = await sharp({
  create: { width: 40, height: 32, channels: 3, background: "#ac132b" },
})
  .png()
  .toBuffer();
const download = mock(() =>
  Promise.resolve({ body: image, contentType: "image/png" })
);
mock.module("@/lib/link-embeds/server", () => ({ fetchEmbedImage: download }));
const { GET: loadImage } = await import("@/app/api/media/lemmy/route");
const { GET } = await import("./route");
const token = crypto.randomUUID();
const originalService = process.env.PROTOCOLS_SERVICE_URL;
const originalToken = process.env.PROTOCOLS_INTERNAL_TOKEN;
const id = crypto.randomUUID();
const live = { removed: false, deleted: false };
const community = {
  ...live,
  id: 12,
  ap_id: `https://piefed.social/c/${id}`,
  name: "music",
  title: "Music",
  nsfw: false,
  visibility: "public",
  icon: `https://example.org/${id}.jpg`,
};
const creator = {
  deleted: false,
  ap_id: "https://example.org/u/someone",
  id: 33,
  name: "someone",
};
const content = {
  ...live,
  creator_id: 33,
  published_at: "2026-12-25T00:00:00Z",
};
const post = {
  ...content,
  id: 14,
  community_id: 12,
  ap_id: `https://example.org/post/${id}`,
  name: "New release",
  comments: 1,
  nsfw: false,
  thumbnail_url: "https://example.org/preview.jpg",
};
const view = {
  creator_banned: false,
  creator_banned_from_community: false,
  community,
  post,
  creator,
};
const comment = {
  ...content,
  id: 20,
  post_id: 14,
  content: "great",
  path: "0.20",
  ap_id: "https://example.org/comment/20",
};
let withdrawn = false;
let missingReplies = false;
const respond = (result: unknown) => Response.json({ result });
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    if (
      request.headers.get("authorization") !== `Bearer ${token}` ||
      request.headers.has("cookie") ||
      request.method !== "GET"
    ) {
      return new Response(null, { status: 403 });
    }
    const params = new URL(request.url).searchParams;

    switch (params.get("kind")) {
      case "directory": {
        return respond({
          items: [
            {
              community: {
                ...community,
                id: params.get("seed") === "lemmy.world" ? 12 : 99,
              },
            },
            {
              community: {
                ...community,
                id: 22,
                ap_id: "https://example.org/c/mature",
                nsfw: true,
              },
            },
          ],
        });
      }
      case "community": {
        return respond({ community_view: { community } });
      }
      case "posts": {
        return respond({
          items: [
            view,
            {
              ...view,
              post: {
                ...post,
                id: 15,
                nsfw: true,
                ap_id: "https://example.org/post/15",
              },
            },
          ],
          next_page: "P25",
        });
      }
      case "post": {
        return respond(
          withdrawn ? null : { post_view: view, community_view: { community } }
        );
      }
      case "comments": {
        return missingReplies
          ? new Response(null, { status: 503 })
          : respond({ items: [{ ...view, comment }] });
      }
      default: {
        return new Response(null, { status: 503 });
      }
    }
  },
});
process.env.PROTOCOLS_SERVICE_URL = server.url.origin;
process.env.PROTOCOLS_INTERNAL_TOKEN = token;
afterAll(() => {
  server.stop(true);
  if (originalService === undefined) {
    delete process.env.PROTOCOLS_SERVICE_URL;
  } else {
    process.env.PROTOCOLS_SERVICE_URL = originalService;
  }
  if (originalToken === undefined) {
    delete process.env.PROTOCOLS_INTERNAL_TOKEN;
  } else {
    process.env.PROTOCOLS_INTERNAL_TOKEN = originalToken;
  }
  redis.disconnect();
  cacheRedis.disconnect();
});
const get = (query = "") =>
  GET(
    new Request(`http://localhost/api/protocols/lemmy${query}`, {
      headers: { cookie: "private=fixture" },
    })
  );

async function payload<T>(query: string): Promise<T> {
  const response = await get(query);
  return response.json();
}
async function status(query: string) {
  const response = await get(query);
  return response.status;
}

test("private directory, signed navigation, partial discussion and withdrawal through the guest gateway", async () => {
  const response = await get();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const directory: LemmyDirectory = await response.json();
  expect(directory.partial).toBe(true);
  expect(directory.communities).toHaveLength(1);
  const [first] = directory.communities;
  expect(first?.id).toBe(community.ap_id);
  expect(first?.icon).toStartWith("/api/media/lemmy?");
  expect(JSON.stringify(directory)).not.toContain(community.icon);
  const path = `?community=${first?.ref}`;
  const feed: LemmyFeed = await payload(path);
  expect(feed.posts).toHaveLength(1);
  expect(feed.posts[0]?.id).toBe(post.ap_id);
  expect(feed.posts[0]?.image).toStartWith("/api/media/lemmy?");
  expect(feed.nextCursor).toBeTruthy();
  expect(await status(`${path}&sort=new&cursor=${feed.nextCursor}`)).toBe(404);
  const link = `?post=${feed.posts[0]?.ref}`;
  const preview = `?preview=${feed.posts[0]?.ref}`;
  const sample = await payload(preview);
  expect(sample).toMatchObject({
    postId: post.ap_id,
    nsfw: false,
    comments: [{ body: "great" }],
  });
  expect(sample).not.toHaveProperty("post");
  expect(await status(`${preview}&post=${feed.posts[0]?.ref}`)).toBe(400);
  const result: LemmyDiscussion = await payload(link);
  expect(result.comments).toMatchObject([{ body: "great", depth: 0 }]);
  expect(result.partial).toBe(false);
  missingReplies = true;
  expect(await payload(preview)).toMatchObject({ comments: [] });
  expect(await payload(link)).toMatchObject({
    partial: true,
    comments: [],
    post: { id: post.ap_id },
  });
  withdrawn = true;
  expect(await status(preview)).toBe(404);
  expect(await status(link)).toBe(404);
  expect(await payload(path)).toMatchObject({ posts: [] });
  expect(await status(`${link}x`)).toBe(404);
  expect(await status("?community=12&community=14")).toBe(400);
  expect(await status("?explicit=1")).toBe(400);
  const icon = new URL(first?.icon ?? "", "http://localhost");
  const invalid = new URL(icon);
  invalid.searchParams.set("revision", "a".repeat(43));
  const denied = await loadImage(new Request(invalid));
  expect(denied.status).toBe(404);
  expect(download).not.toHaveBeenCalled();
  const normalized = await sharp(image).jpeg({ quality: 82 }).toBuffer();
  const reference = `lemmy:${createHash("sha256").update(normalized).digest("hex")}`;
  const { key } = mediaSafetyInput([reference], "");
  try {
    await cacheRedis.set(key, "safe", "EX", 60);
    const burst = await Promise.all(
      Array.from({ length: 24 }, () => loadImage(new Request(icon)))
    );
    expect(burst.every((entry) => entry.status === 200)).toBe(true);
    expect(download).toHaveBeenCalledTimes(1);
    const safe = await loadImage(new Request(icon));
    expect(safe.headers.get("content-type")).toBe("image/jpeg");
    expect(safe.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await safe.arrayBuffer())).toEqual(normalized);
    expect(download).toHaveBeenCalledWith(community.icon, 0);
    // Simulate independent eviction after the download lock expires.
    const pointer = createHash("sha256")
      .update(JSON.stringify([community.icon, false, false]))
      .digest("hex");
    await redis.del(`asm:lemmy:asset:${pointer}:lock`);
    await cacheRedis.del(`asm:thumbnail:${reference}`);
    const restored = await loadImage(new Request(icon));
    expect(restored.status).toBe(200);
    expect(download).toHaveBeenCalledTimes(2);
    await cacheRedis.set(key, "explicit", "EX", 60);
    const unsafe = await loadImage(new Request(icon));
    expect(unsafe.status).toBe(404);
    await cacheRedis.set(key, "uncertain", "EX", 60);
    const uncertain = await loadImage(new Request(icon));
    expect(uncertain.status).toBe(404);
    await cacheRedis.set(key, "safe", "EX", 60);
    community.nsfw = true;
    expect(await payload("")).toMatchObject({ communities: [] });
    community.nsfw = false;
    const stale = await loadImage(new Request(icon));
    expect(stale.status).toBe(404);
    expect(await status(path)).toBe(404);
    expect(download).toHaveBeenCalledTimes(2);
  } finally {
    await cacheRedis.del(key, `asm:thumbnail:${reference}`);
  }
}, 15_000);
