import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  cacheRedis,
  mediaSafetyInput,
  EXTERNAL_MEDIA_SAFETY_VERSION,
  redis,
  releaseExternalMediaSafetyClaim,
} from "@asm/db";
import {
  mastodonAttachmentPath,
  mastodonInventoryKey,
} from "@asm/protocols/discovery";
import sharp from "sharp";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run external media worker tests with bun run test --integration."
  );
}

let explicit = 0.01;
let sexualized = 0.01;
let failProvider = false;
let deferProvider = false;
class DeferredAssessmentError extends Error {
  override name = "DeferredAssessmentError";
  retryAt = Date.now() + 60_000;
}
let reads = 0;
let evaluations = 0;
const originalFetch = globalThis.fetch;
const environment = {
  CLASSIFIER_API_TOKEN: "",
  CLASSIFIER_URL: "",
  EXTERNAL_CLEF_ENABLED: true,
};
const assessmentOrder: string[] = [];
const ambiguousScores = {
  label: "SFW",
  model: {
    revision: "54f4560bd9c5ee92d45dc30418a8f8680e80de6d",
    sha256: "8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689",
  },
  probabilities: { NSFL: 0.03, NSFW: 0.08, SFW: 0.89 },
  timing: { decodeMs: 1, inferenceMs: 2, queuedMs: 0, totalMs: 3 },
};
mock.module("../../analyze/classification/swiftformer", () => ({
  evaluateSwiftformer: () => {
    assessmentOrder.push("local");
    return Promise.resolve(ambiguousScores);
  },
  parseSwiftformerResult: () => ambiguousScores,
}));
mock.module("../../runtime/env", () => ({ workerEnv: environment }));
mock.module("../../analyze/classification/clef", () => ({
  ClefDeferredError: DeferredAssessmentError,
  evaluateClef: () => {
    evaluations += 1;
    assessmentOrder.push("contextual");
    if (deferProvider) {
      return Promise.reject(new DeferredAssessmentError());
    }
    return failProvider
      ? Promise.reject(new Error("provider offline"))
      : Promise.resolve({
          probabilities: { explicit, graphic_violence: 0.01, sexualized },
        });
  },
}));
const dns = await import("node:dns/promises");
mock.module("node:dns/promises", () => ({
  ...dns,
  lookup: () => Promise.resolve([{ address: "1.1.1.1", family: 4 }]),
}));
const {
  externalSafetyImageUrl,
  processExternalMediaSafety,
  ExternalMediaDownloadDeferredError,
} = await import("./external-media-safety");
let jpeg: Uint8Array<ArrayBuffer>;
let color = 0;
const input = {
  images: ["https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:artist/cid"],
  key: `external:media-safety:${EXTERNAL_MEDIA_SAFETY_VERSION}:${crypto.randomUUID().replaceAll("-", "").repeat(2)}`,
  owner: crypto.randomUUID(),
  queuedAt: Date.now(),
  text: "Unlabelled artwork",
};
const claimKey = `${input.key}:queued`;

beforeEach(async () => {
  input.queuedAt = Date.now();
  await redis.del(input.key);
  const bucket = `external:media-safety:admission:${Math.floor(input.queuedAt / 900_000)}`;
  await redis
    .multi()
    .set(claimKey, input.owner, "EX", 900)
    .incr(bucket)
    .expire(bucket, 900)
    .exec();
  color += 1;
  jpeg = Uint8Array.from(
    await sharp({
      create: {
        background: { b: 255, g: color * 7, r: 0 },
        channels: 3,
        height: 12,
        width: 12,
      },
    })
      .jpeg()
      .toBuffer()
  );
  environment.EXTERNAL_CLEF_ENABLED = true;
  explicit = 0.01;
  sexualized = 0.01;
  failProvider = false;
  deferProvider = false;
  environment.CLASSIFIER_URL = "";
  environment.CLASSIFIER_API_TOKEN = "";
  assessmentOrder.length = 0;
  reads = 0;
  evaluations = 0;
  globalThis.fetch = Object.assign(
    mock(() => {
      reads += 1;
      return Promise.resolve(new Response(jpeg));
    }),
    { preconnect: originalFetch.preconnect }
  );
});
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await releaseExternalMediaSafetyClaim(input);
});

afterAll(() => redis.disconnect());

test("unlabelled fetish artwork fails the visual gate even with a low nudity score", async () => {
  sexualized = 0.95;
  await processExternalMediaSafety(input);
  expect(await redis.get(input.key)).toBe("explicit");
});

test("only a completed safe image assessment publishes a reusable verdict", async () => {
  await processExternalMediaSafety(input);
  expect(await redis.get(input.key)).toBe("safe");
  await redis.del(input.key);
  failProvider = true;
  await expect(processExternalMediaSafety(input)).rejects.toThrow(
    "provider offline"
  );
  expect(await redis.get(input.key)).toBeNull();
});

test("private hosts, credentials, non-image routes and stale jobs never trigger outbound reads", async () => {
  for (const url of [
    "http://127.0.0.1/private",
    "https://cdn.bsky.app.evil.test/img/feed_thumbnail/plain/x",
    "https://token@cdn.bsky.app/img/feed_thumbnail/plain/x",
    "https://cdn.bsky.app/private",
    "https://video.bsky.app/watch/x/y/playlist.m3u8",
  ]) {
    expect(() => externalSafetyImageUrl(url)).toThrow();
  }
  expect(
    externalSafetyImageUrl(
      "https://video.bsky.app/watch/did%3Aplc%3Aartist/cid/thumbnail.jpg"
    ).hostname
  ).toBe("video.bsky.app");
  await processExternalMediaSafety({
    ...input,
    owner: undefined,
    queuedAt: Date.now() - 900_001,
  });
  expect(reads).toBe(0);
});

test("Bluesky video thumbnails follow only validated image redirects and then receive a real assessment", async () => {
  const urls: string[] = [];
  const destination =
    "https://video.cdn.bsky.app/hls/did:plc:artist/cid/thumbnail.jpg";
  globalThis.fetch = Object.assign(
    mock((url: string | URL | Request, init?: RequestInit) => {
      urls.push(String(url));
      expect(init?.redirect).toBe("manual");
      return Promise.resolve(
        urls.length === 1
          ? new Response(null, {
              headers: { location: destination },
              status: 302,
            })
          : new Response(jpeg)
      );
    }),
    { preconnect: originalFetch.preconnect }
  );
  await processExternalMediaSafety({
    ...input,
    images: [
      "https://video.bsky.app/watch/did%3Aplc%3Aartist/cid/thumbnail.jpg",
    ],
  });
  expect(urls).toHaveLength(2);
  expect(urls[1]).toBe(destination);
  expect(await redis.get(input.key)).toBe("safe");
});

test.each([
  "http://127.0.0.1/thumbnail.jpg",
  "https://video.cdn.bsky.app.evil.test/hls/a/b/thumbnail.jpg",
  "https://video.cdn.bsky.app/hls/a/b/playlist.m3u8",
])(
  "unsafe redirect destinations never receive a request or publish a safe verdict: %s",
  async (location) => {
    globalThis.fetch = Object.assign(
      mock(() => {
        reads += 1;
        return Promise.resolve(
          new Response(null, { headers: { location }, status: 302 })
        );
      }),
      { preconnect: originalFetch.preconnect }
    );
    await expect(processExternalMediaSafety(input)).rejects.toThrow(
      "Unsupported"
    );
    expect(reads).toBe(1);
    expect(await redis.get(input.key)).toBeNull();
  }
);

test("a redirect loop stops after a bounded number of validated hops", async () => {
  globalThis.fetch = Object.assign(
    mock(() => {
      reads += 1;
      return Promise.resolve(
        new Response(null, {
          headers: { location: input.images[0] },
          status: 302,
        })
      );
    }),
    { preconnect: originalFetch.preconnect }
  );
  await expect(processExternalMediaSafety(input)).rejects.toThrow("HTTP 302");
  expect(reads).toBe(4);
  expect(await redis.get(input.key)).toBeNull();
});

test.each([404, 410, 422])(
  "missing image HTTP %i is briefly cached without inference or a safe verdict",
  async (status) => {
    globalThis.fetch = Object.assign(
      () => Promise.resolve(new Response(null, { status })),
      {
        preconnect: originalFetch.preconnect,
      }
    );
    await processExternalMediaSafety(input);
    expect(await redis.get(input.key)).toBe("unavailable");
    expect(await redis.ttl(input.key)).toBeGreaterThan(0);
    expect(await redis.ttl(input.key)).toBeLessThanOrEqual(300);
    expect(evaluations).toBe(0);
  }
);

test.each([403, 429, 503])(
  "transient image HTTP %i defers safely before spending inference quota",
  async (status) => {
    globalThis.fetch = Object.assign(
      () =>
        Promise.resolve(
          new Response(null, { headers: { "retry-after": "60" }, status })
        ),
      { preconnect: originalFetch.preconnect }
    );
    await expect(processExternalMediaSafety(input)).rejects.toBeInstanceOf(
      ExternalMediaDownloadDeferredError
    );
    expect(await redis.get(input.key)).toBeNull();
    expect(evaluations).toBe(0);
  }
);

test("exhausted free contextual allowance withholds ambiguity without delaying all local assessments", async () => {
  environment.CLASSIFIER_URL = "https://classifier.test";
  environment.CLASSIFIER_API_TOKEN = "configured";
  deferProvider = true;
  await processExternalMediaSafety(input);
  expect(await redis.get(input.key)).toBe("uncertain");
  expect(evaluations).toBe(1);
  expect(assessmentOrder).toEqual(["local", "contextual"]);
  expect(await redis.get(claimKey)).toBeNull();
});

test("local-only ambiguity is cached as uncertain and releases the queue claim", async () => {
  environment.EXTERNAL_CLEF_ENABLED = false;
  environment.CLASSIFIER_URL = "https://classifier.test";
  environment.CLASSIFIER_API_TOKEN = "configured";
  await processExternalMediaSafety(input);
  expect(await redis.get(input.key)).toBe("uncertain");
  expect(evaluations).toBe(0);
  expect(assessmentOrder).toEqual(["local"]);
  expect(await redis.get(claimKey)).toBeNull();
});

test("no configured classifier with remote disabled avoids image downloads and inference", async () => {
  environment.EXTERNAL_CLEF_ENABLED = false;
  await processExternalMediaSafety(input);
  expect(await redis.get(input.key)).toBe("uncertain");
  expect(reads).toBe(0);
  expect(evaluations).toBe(0);
  expect(await redis.get(claimKey)).toBeNull();
});

test.each([
  { token: "", url: "https://classifier.test" },
  { token: "configured", url: "" },
])(
  "incomplete local configuration preserves contextual deferral and its queue claim (%j)",
  async ({ token, url }) => {
    environment.CLASSIFIER_URL = url;
    environment.CLASSIFIER_API_TOKEN = token;
    deferProvider = true;
    await expect(processExternalMediaSafety(input)).rejects.toBeInstanceOf(
      DeferredAssessmentError
    );
    expect(await redis.get(input.key)).toBeNull();
    expect(assessmentOrder).toEqual(["contextual"]);
    expect(await redis.get(claimKey)).toBe(input.owner);
  }
);

test.each([
  Object.assign(new TypeError("connection reset"), { code: "ECONNRESET" }),
  new TypeError("ECONNRESET: The socket connection was closed unexpectedly."),
])(
  "socket resets defer the assessment without publishing a safety verdict",
  async (failure) => {
    globalThis.fetch = Object.assign(() => Promise.reject(failure), {
      preconnect: originalFetch.preconnect,
    });
    await expect(processExternalMediaSafety(input)).rejects.toBeInstanceOf(
      ExternalMediaDownloadDeferredError
    );
    expect(await redis.get(input.key)).toBeNull();
    expect(evaluations).toBe(0);
  }
);

test.each(["world", "lemmy"])(
  "%s jobs classify a digest-bound thumbnail without allowing a new worker download host",
  async (provider) => {
    const { createHash } = await import("node:crypto");

    const reference = `${provider}:${createHash("sha256").update(jpeg).digest("hex")}`;
    const key = `asm:thumbnail:${reference}`;
    const task = {
      ...mediaSafetyInput([reference], "Publisher story"),
      queuedAt: Date.now(),
    };
    try {
      await cacheRedis.set(key, Buffer.from(jpeg), "EX", 60);
      await processExternalMediaSafety(task);
      expect(await cacheRedis.get(task.key)).toBe("safe");
      expect(reads).toBe(0);
      await cacheRedis.set(key, "different bytes", "EX", 60);
      const replacement = {
        ...mediaSafetyInput([reference], "new edition"),
        queuedAt: Date.now(),
      };
      await processExternalMediaSafety(replacement);
      expect(await cacheRedis.get(replacement.key)).toBe("unavailable");
      await cacheRedis.del(replacement.key);
      expect(() =>
        externalSafetyImageUrl("https://example.org/news.jpg")
      ).toThrow();
    } finally {
      await cacheRedis.del(key, task.key);
    }
  }
);

test.each(["inventory", "direct"])(
  "only classified Mastodon MP4 bytes and a sampled frame become playable via %s",
  async (mode) => {
    const video = Bun.spawnSync([
      "ffmpeg",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=160x120:r=12:d=1",
      "-an",
      "-c:v",
      "libx264",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ]);
    expect(video.exitCode).toBe(0);
    const version = Date.now();
    const resource = mastodonAttachmentPath(
      "https://mastodon.social/users/team/statuses/123",
      new Date(version).toISOString(),
      0
    );
    const origin =
      "https://files.mastodon.social/media_attachments/files/111/222/333/original/clip.mp4";
    const key =
      mode === "direct"
        ? `${mastodonInventoryKey}:direct:123`
        : `${mastodonInventoryKey}:clips`;
    const revision = `${mastodonInventoryKey}:revision:123`;
    const job = {
      ...mediaSafetyInput([resource], "Birds"),
      queuedAt: Date.now(),
    };
    const playback = `${job.key}:clip`;
    globalThis.fetch = Object.assign(
      mock((target: URL, init?: RequestInit) => {
        expect(target.hostname).toBe("1.1.1.1");
        expect(init?.redirect).toBe("error");
        expect(new Headers(init?.headers).get("host")).toBe(
          "files.mastodon.social"
        );
        return Promise.resolve(
          new Response(new Uint8Array(video.stdout), {
            headers: { "Content-Type": "video/mp4" },
          })
        );
      }),
      { preconnect: originalFetch.preconnect }
    ) as typeof fetch;
    await redis.del(mastodonInventoryKey);
    if (mode === "inventory") {
      await redis.set(mastodonInventoryKey, "[]", "EX", 60);
    }
    await redis.set(revision, version, "EX", 90);
    await redis.hset(key, resource, origin);
    try {
      await processExternalMediaSafety(job);
      expect(await cacheRedis.get(job.key)).toBe("safe");
      const played = await cacheRedis.getBuffer(playback);
      expect(played?.toString("ascii", 4, 8)).toBe("ftyp");
      const poster = await cacheRedis.getBuffer(`${playback}:poster`);
      expect(poster?.readUInt16BE(0)).toBe(65_496);
      expect(await cacheRedis.ttl(playback)).toBeLessThanOrEqual(120);
      expect(evaluations).toBeGreaterThan(0);
    } finally {
      await redis.del(key, mastodonInventoryKey, revision);
      await cacheRedis.del(
        job.key,
        playback,
        `${playback}:poster`,
        `${playback}:manifest`
      );
    }
  }
);

test.each(["direct", "inventory"])(
  "each %s gallery requires every authorized JPEG and loses publication when withdrawn",
  async (mode) => {
    const revision = new Date().toISOString();
    const resources = [0, 1].map((index) =>
      mastodonAttachmentPath(
        "https://mastodon.social/users/team/statuses/123",
        revision,
        index
      )
    );
    const sources = [1, 2].map(
      (id) =>
        `https://files.mastodon.social/media_attachments/files/111/222/33${id}/original/photo.jpeg`
    );
    const key =
      mode === "direct"
        ? `${mastodonInventoryKey}:direct:123`
        : `${mastodonInventoryKey}:clips`;
    const version = `${mastodonInventoryKey}:revision:123`;
    const withdrawn = `${mastodonInventoryKey}:withdrawn:123`;
    const job = {
      ...mediaSafetyInput(resources, "Gallery"),
      owner: crypto.randomUUID(),
      queuedAt: Date.now(),
    };
    const manifest = `${job.key}:photos`;
    let withdraw = false;
    globalThis.fetch = Object.assign(
      mock(async (target: URL, init?: RequestInit) => {
        expect(target.hostname).toBe("1.1.1.1");
        expect(init?.redirect).toBe("error");
        if (withdraw) {
          await redis.set(withdrawn, "1", "EX", 60);
        }
        return new Response(jpeg, {
          headers: { "content-type": "image/jpeg" },
        });
      }),
      { preconnect: originalFetch.preconnect }
    ) as typeof fetch;
    try {
      if (mode === "inventory") {
        await redis.set(mastodonInventoryKey, "[]", "EX", 60);
      }
      const claim = `${job.key}:queued`;
      await redis.set(claim, job.owner, "EX", 60);
      await processExternalMediaSafety(job);
      expect(await redis.exists(claim)).toBe(0);
      expect(await cacheRedis.exists(manifest, job.key)).toBe(0);
      expect(globalThis.fetch).not.toHaveBeenCalled();
      await redis.set(version, Date.parse(revision), "EX", 90);
      await redis.hset(key, resources[0], sources[0]);
      await processExternalMediaSafety(job);
      expect(globalThis.fetch).not.toHaveBeenCalled();
      if (mode === "direct") {
        const noisy = Buffer.alloc(1200 * 1200 * 3);
        for (let i = 0; i < noisy.length; i += 1) {
          noisy[i] = (i * 123 + (i >> 5) * 93) % 256;
        }
        jpeg = Uint8Array.from(
          await sharp(noisy, {
            raw: { width: 1200, height: 1200, channels: 3 },
          })
            .jpeg({ quality: 88 })
            .toBuffer()
        );
        expect(jpeg.length).toBeGreaterThan(196_608);
      }
      await redis.hset(key, resources[0], sources[0], resources[1], sources[1]);
      await processExternalMediaSafety(job);
      expect(await cacheRedis.get(job.key)).toBe("safe");
      const photos = JSON.parse((await cacheRedis.get(manifest)) ?? "[]");
      expect(photos).toHaveLength(2);
      expect(photos[1]?.source).toBe(sources[1]);
      const thumbnail = `asm:thumbnail:mastodon:${photos[0].digest}`;
      const bytes = await cacheRedis.getBuffer(thumbnail);
      expect(bytes?.readUInt16BE(0)).toBe(65_496);
      expect(bytes?.length).toBeLessThanOrEqual(196_608);
      if (mode === "direct") {
        if (!bytes) {
          throw new Error("Expected a classified thumbnail");
        }
        const metadata = await sharp(bytes).metadata();
        expect(metadata.width).toBe(640);
      }
      await cacheRedis.del(thumbnail, manifest, job.key);
      withdraw = true;
      jpeg = Uint8Array.from(
        await sharp(jpeg).resize(12, 12).jpeg().toBuffer()
      );
      await processExternalMediaSafety(job);
      expect(await cacheRedis.exists(manifest, job.key, thumbnail)).toBe(0);
    } finally {
      await redis.del(
        key,
        version,
        withdrawn,
        mastodonInventoryKey,
        "asm:mastodon:downloads",
        `${job.key}:queued`
      );
      await cacheRedis.del(job.key, manifest);
    }
  }
);
