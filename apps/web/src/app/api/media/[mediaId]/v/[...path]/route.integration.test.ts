import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  mock,
  test,
} from "bun:test";

import {
  closePrisma,
  prisma,
  readNetworkPreferences,
  redis,
  saveNetworkPreferences,
} from "@asm/db";
import {
  DeleteBucketPolicyCommand,
  DeleteObjectCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";

import { ASMOB_BUCKET, asmobClient } from "@/lib/media/object-storage";
import { setAdultBirthday } from "@/lib/test-support/adult-viewer";

const owner = crypto.randomUUID();
const stranger = crypto.randomUUID();
const bytes = "partial".padEnd(2048, "x");
let viewerId: string | null;
let mediaId: string;
let postId: string;
let nativeKey: string;
let variantKey: string;
let posterKey: string;

mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () =>
    Promise.resolve(viewerId ? { user: { id: viewerId } } : null),
}));
const { GET } = await import("./route");
const { GET: getOriginal } = await import("../../route");

function variant(range?: string, name = "mp4-h264.mp4") {
  return GET(
    new Request(`https://example.test/api/media/${mediaId}/v/${name}`, {
      headers: range ? { Range: range } : undefined,
    }),
    { params: Promise.resolve({ mediaId, path: [name] }) }
  );
}

function original(options?: { poster?: boolean; range?: string }) {
  return getOriginal(
    new Request(
      `https://example.test/api/media/${mediaId}${options?.poster ? "?thumb=1" : ""}`,
      {
        headers: options?.range ? { Range: options.range } : undefined,
      }
    ),
    { params: Promise.resolve({ mediaId }) }
  );
}

function media() {
  return prisma.orm.public.PostMedia.where({ id: mediaId });
}

async function explicitBrowsing(enabled: boolean) {
  await setAdultBirthday(owner);
  const { preferences, revision } = await readNetworkPreferences(owner);
  await saveNetworkPreferences(
    owner,
    { ...preferences, showExplicitContent: enabled },
    revision
  );
}

function put(key: string, body: string, type = "video/mp4") {
  return asmobClient.send(
    new PutObjectCommand({
      Body: body,
      Bucket: ASMOB_BUCKET,
      ContentType: type,
      Key: key,
    })
  );
}

function remove(key: string) {
  return asmobClient.send(
    new DeleteObjectCommand({ Bucket: ASMOB_BUCKET, Key: key })
  );
}

beforeAll(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run media delivery tests with bun run test --integration."
    );
  }
  await prisma.orm.public.Users.createAll(
    [owner, stranger].map((id) => ({ displayName: id, id, username: id }))
  );
});

beforeEach(async () => {
  viewerId = owner;
  mediaId = crypto.randomUUID();
  nativeKey = `variant-integration/${mediaId}/original.mp4`;
  variantKey = `variant-integration/${mediaId}/mp4-h264.mp4`;
  posterKey = `variant-integration/${mediaId}/poster.jpg`;
  const post = await prisma.orm.public.Posts.create({
    content: "Test video",
    userId: owner,
  });
  postId = post.id;
  await prisma.orm.public.PostMedia.create({
    _type: "VIDEO",
    id: mediaId,
    key: nativeKey,
    mimeType: "video/mp4",
    postId,
    publishedKey: nativeKey,
    size: bytes.length,
    status: "READY",
    url: `/api/media/${mediaId}`,
    userId: owner,
  });
  await prisma.orm.public.PostMediaDerivatives.createAll([
    {
      key: variantKey,
      kind: "mp4",
      mediaId,
      mimeType: "video/mp4",
      pipelineVersion: "integration",
      variant: "h264",
    },
    {
      key: posterKey,
      kind: "poster",
      mediaId,
      mimeType: "image/jpeg",
      pipelineVersion: "integration",
    },
  ]);
});

afterEach(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    return;
  }
  await Promise.all([nativeKey, variantKey, posterKey].map(remove));
  await media().deleteAndCount();
  await prisma.orm.public.Posts.where({ id: postId }).deleteAndCount();
  await explicitBrowsing(false);
});

afterAll(async () => {
  if (process.env.ASM_TEST_CONTAINERS === "1") {
    await prisma.orm.public.Users.where((user) =>
      user.id.in([owner, stranger])
    ).deleteAndCount();
  }
  redis.disconnect();
  asmobClient.destroy();
  await closePrisma();
});

test.each([false, true])(
  "owned draft posters are private with explicit classification %s",
  async (explicit) => {
    await media().updateFirst({ postId: null, safety: { explicit } });
    await put(posterKey, "poster", "image/jpeg");
    const poster = await original({ poster: true });
    expect(poster.status).toBe(200);
    expect(poster.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await poster.text()).toBe("poster");
    viewerId = null;
    const signedOut = await original({ poster: true });
    expect(signedOut.ok).toBe(false);
  }
);

test("safe public posters are cached and explicit posters require opt-in and stay private", async () => {
  await put(posterKey, "poster", "image/jpeg");
  const preview = await original({ poster: true });
  expect(preview.status).toBe(200);
  expect(preview.headers.get("Cache-Control")).toBe(
    "public, max-age=31536000, immutable"
  );
  await preview.body?.cancel();
  await media().updateFirst({ safety: { explicit: true } });
  const hidden = await original({ poster: true });
  expect(hidden.status).toBe(404);
  await explicitBrowsing(true);
  const visible = await original({ poster: true });
  expect(visible.status).toBe(200);
  expect(visible.headers.get("Cache-Control")).toBe("private, no-store");
  await visible.body?.cancel();
});

test.each([
  ["variant", () => variant("bytes=0-6")],
  ["original", () => original({ range: "bytes=0-6" })],
] as const)(
  "%s ranges on explicit drafts stay readable only to the uploader",
  async (_kind, read) => {
    await media().updateFirst({ postId: null, safety: { explicit: true } });
    await Promise.all([put(nativeKey, bytes), put(variantKey, bytes)]);
    const owned = await read();
    expect(owned.status).toBe(206);
    expect(owned.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await owned.text()).toBe("partial");

    viewerId = null;
    const guest = await read();
    expect(guest.status).toBe(404);
    viewerId = stranger;
    const other = await read();
    expect(other.status).toBe(404);
    viewerId = owner;
    await media().updateFirst({ postId });
    const published = await read();
    expect(published.status).toBe(404);

    const comment = await prisma.orm.public.Comments.create({
      content: "Media fixture",
      postId,
      userId: owner,
    });
    await media().updateFirst({ commentId: comment.id, postId: null });
    const attachedToComment = await read();
    expect(attachedToComment.status).toBe(404);
    const chat = await prisma.orm.public.MessageConversations.create({
      _type: "DM",
    });
    try {
      await media().updateFirst({
        commentId: null,
        messageConversationId: chat.id,
      });
      const attachedToChat = await read();
      expect(attachedToChat.status).toBe(404);
    } finally {
      await media().updateFirst({ messageConversationId: null });
      await prisma.orm.public.MessageConversations.where({
        id: chat.id,
      }).deleteAndCount();
    }
  }
);

test("explicit post variants require saved opt-in and never enter a public cache", async () => {
  await prisma.orm.public.Posts.where({ id: postId }).updateFirst({
    explicitContent: true,
  });
  await put(variantKey, bytes);
  const hidden = await variant("bytes=0-6");
  expect(hidden.status).toBe(404);
  await explicitBrowsing(true);
  const allowed = await variant("bytes=0-6");
  expect(allowed.status).toBe(206);
  expect(allowed.headers.get("Cache-Control")).toBe("private, no-store");
  await allowed.body?.cancel();
});

test("missing RustFS objects return 404 with or without a Range header", async () => {
  const [normal, ranged] = await Promise.all([variant(), variant("bytes=0-6")]);
  expect(normal.status).toBe(404);
  expect(ranged.status).toBe(404);
});

test("a RustFS authorization failure returns 500 on the ranged path", async () => {
  await put(variantKey, bytes);
  await asmobClient.send(
    new PutBucketPolicyCommand({
      Bucket: ASMOB_BUCKET,
      Policy: JSON.stringify({
        Statement: [
          {
            Action: "s3:GetObject",
            Effect: "Deny",
            Principal: "*",
            Resource: `arn:aws:s3:::${ASMOB_BUCKET}/${variantKey}`,
          },
        ],
        Version: "2012-10-17",
      }),
    })
  );
  try {
    const response = await variant("bytes=0-6");
    expect(response.status).toBe(500);
  } finally {
    await asmobClient.send(
      new DeleteBucketPolicyCommand({ Bucket: ASMOB_BUCKET })
    );
  }
});

test("real RustFS ranges return exact partial bytes and reject unsatisfiable offsets", async () => {
  await put(variantKey, bytes);
  const partial = await variant("bytes=0-6");
  expect(partial.status).toBe(206);
  expect(partial.headers.get("Content-Range")).toBe("bytes 0-6/2048");
  expect(await partial.text()).toBe("partial");
  const impossible = await variant("bytes=3000-3001");
  expect(impossible.status).toBe(416);
});

test.each(["mp4-h264", "webm-av1", "mp4-h264.mp4", "webm-av1.webm"])(
  "progressive playback preserves nonzero ranges and bypasses the shared cache for %s",
  async (name) => {
    viewerId = null;
    await put(variantKey, bytes);
    const result = await variant("bytes=2-5", name);
    expect(result.status).toBe(206);
    expect(result.headers.get("Content-Range")).toBe("bytes 2-5/2048");
    expect(result.headers.get("Content-Type")).toBe("video/mp4");
    expect(result.headers.get("CDN-Cache-Control")).toBe("no-store");
    expect(result.headers.get("Cache-Control")).toBe(
      "private, max-age=300, must-revalidate"
    );
    expect(await result.text()).toBe("rtia");
    await media().updateFirst({ postId: null });
    const denied = await variant("bytes=2-5", name);
    expect(denied.ok).toBe(false);
  }
);

test("deleted media rows are refused even when their storage object still exists", async () => {
  await put(variantKey, bytes);
  await media().updateFirst({ status: "DELETED" });
  const response = await variant("bytes=0-6");
  expect(response.status).toBe(404);
});

test.each([true, false])(
  "comment media access is revoked in every route when viewer blocks author = %s",
  async (viewerBlocksAuthor) => {
    const commenter = crypto.randomUUID();
    await prisma.orm.public.Users.create({
      displayName: commenter,
      id: commenter,
      username: commenter,
    });
    const comment = await prisma.orm.public.Comments.create({
      postId,
      userId: commenter,
      content: "Comment on a third party's post",
    });
    const { GET: getStatus } = await import("../../status/route");
    const { GET: download } = await import("../../../download/[mediaId]/route");
    const readStatus = () =>
      getStatus(
        new Request(`https://example.test/api/media/${mediaId}/status`),
        { params: Promise.resolve({ mediaId }) }
      );
    viewerId = stranger;
    try {
      await media().updateFirst({
        commentId: comment.id,
        postId: null,
        altText: "Comment metadata",
      });
      await Promise.all([put(nativeKey, bytes), put(variantKey, bytes)]);
      const permitted = await Promise.all([
        original(),
        variant(),
        readStatus(),
      ]);
      expect(permitted.map(({ status }) => status)).toEqual([200, 200, 200]);
      for (const response of permitted) {
        expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      }
      await Promise.all(permitted.map((response) => response.arrayBuffer()));

      const block = viewerBlocksAuthor
        ? { blockerId: stranger, blockedId: commenter }
        : { blockerId: commenter, blockedId: stranger };
      await prisma.orm.public.Blocks.create(block);
      const denied = await Promise.all([
        original(),
        original({ poster: true }),
        variant(),
        readStatus(),
        download(
          new Request(`https://example.test/api/media/download/${mediaId}`),
          { params: Promise.resolve({ mediaId }) }
        ),
      ]);
      expect(denied.map(({ status }) => status)).toEqual([
        404, 404, 404, 404, 404,
      ]);

      await prisma.orm.public.Blocks.where(block).deleteAndCount();
      const restored = await readStatus();
      expect(restored.status).toBe(200);
      await prisma.orm.public.Comments.where({ id: comment.id }).updateFirst({
        deleted: true,
      });
      const deleted = await Promise.all([original(), readStatus()]);
      expect(deleted.map((response) => response.status)).toEqual([404, 404]);
    } finally {
      await media().updateFirst({ commentId: null });
      await prisma.orm.public.Users.where({ id: commenter }).deleteAndCount();
    }
  }
);

test("a revalidated master sees new renditions at the same key and pins every URI", async () => {
  const id = crypto.randomUUID();
  const key = `derived/v4/${mediaId}/${id}/hls/master.m3u8`;
  const mimeType = "application/vnd.apple.mpegurl";
  const master = (headers: Record<string, string> = {}) =>
    GET(
      new Request(
        `https://example.test/api/media/${mediaId}/v/hls/master.m3u8`,
        { headers }
      ),
      { params: Promise.resolve({ mediaId, path: ["hls", "master.m3u8"] }) }
    );
  await prisma.orm.public.PostMediaDerivatives.create({
    key,
    kind: "hls",
    mediaId,
    mimeType,
    pipelineVersion: "4",
    variant: "master",
  });
  try {
    const initial = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n360p.m3u8\n";
    await put(key, initial, mimeType);
    const first = await master();
    expect(first.status).toBe(200);
    expect(await first.text()).toContain(`360p.m3u8?g=v4.${id}`);
    const tag = first.headers.get("etag") ?? "";
    expect(tag).toBeTruthy();
    await put(
      key,
      `${initial}#EXT-X-STREAM-INF:BANDWIDTH=2500000\n720p.m3u8\n`,
      mimeType
    );
    const full = await master({ "If-None-Match": tag });
    expect(full.status).toBe(200);
    const text = await full.text();
    expect(text).toContain(`720p.m3u8?g=v4.${id}`);
    const updated = full.headers.get("etag") ?? "";
    expect(updated).not.toBe(tag);
    expect(full.headers.get("cache-control")).toContain("no-cache");
    const fresh = await master({ "If-None-Match": `"old", W/${updated}` });
    expect(fresh.status).toBe(304);
    expect(fresh.headers.has("content-length")).toBe(false);
    const ranged = await master({ Range: "bytes=0-15" });
    expect(ranged.status).toBe(200);
    expect(await ranged.text()).toBe(text);
    expect(ranged.headers.get("etag")).toBe(updated);
  } finally {
    await remove(key);
  }
});
