import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import {
  cacheRedis,
  externalMediaVerdicts,
  mediaSafetyInput,
  redis,
} from "@asm/db";
import { abortable } from "@asm/protocols/discovery";
import { sources } from "@asm/ui/lib/world-stories";
import type { WorldStory } from "@asm/ui/lib/world-stories";
import { metrics } from "@opentelemetry/api";
import sharp from "sharp";

import { fetchEmbedImage, resolveLinkEmbed } from "@/lib/link-embeds/server";

const counter = metrics
  .getMeter("asm-web")
  .createCounter("asm.world.thumbnails");
const digest = (data: Uint8Array | string) =>
  createHash("sha256").update(data).digest("hex");
const pointer = (story: WorldStory) =>
  `asm:world:thumbnail:v1:${digest(JSON.stringify([story.key, story.image, story.title, story.summary]))}`;
const validReference = /^world:[a-f0-9]{64}$/u;
interface ThumbnailRead {
  deadline: AbortSignal;
  interactive: boolean;
  stage:
    | "warm"
    | "pointer"
    | "admission"
    | "peer"
    | "preview"
    | "download"
    | "transform"
    | "store"
    | "review"
    | "verify";
}
const waiting = new Map<string, Promise<Buffer | null>>();

// Image acquisition is bounded separately from classifier admission. Interactive
// reads have spare slots even during a backlog of unseen publisher editions.
const admission = `
local n=tonumber(redis.call('GET',KEYS[1]) or '0')
if n>=tonumber(ARGV[1]) then return 0 end
if not redis.call('SET',KEYS[2],'1','EX',15,'NX') then return -1 end
if redis.call('INCR',KEYS[1])==1 then redis.call('EXPIRE',KEYS[1],90) end
return 1`;

function normalizePointer(value: string | null) {
  return value && (value === "missing" || validReference.test(value))
    ? value
    : null;
}

// Sharp reports these input failures without error codes. Leave unrecognized
// exceptions and processing timeouts retryable after the normal transfer lock.
const invalidInputs = new Set([
  "Input buffer contains unsupported image format",
  "Input buffer has corrupt header:",
  "vipspng: libpng read error",
  "VipsJpeg: premature end of JPEG image",
]);

function rejectedInput(error: unknown) {
  if (!(error instanceof Error)) {
    return null;
  }
  if (error.message === "Input image exceeds pixel limit") {
    return "pixel_limit";
  }
  return invalidInputs.has(error.message) ? "invalid_input" : null;
}

async function acquire(story: WorldStory, key: string, read: ThumbnailRead) {
  const budget = `asm:world:downloads:${Math.floor(Date.now() / 60_000)}`;
  read.stage = "admission";
  const status = await redis.eval(
    admission,
    2,
    budget,
    `${key}:lock`,
    read.interactive ? 36 : 12
  );
  if (status !== 1) {
    if (status === -1 && read.interactive) {
      // Another process owns the transfer. Reuse only its pointer, never its verdict.
      read.stage = "peer";
      for (const wait of [80, 160, 320, 640]) {
        // oxlint-disable-next-line no-await-in-loop -- Stagger the shared cache reads.
        await delay(wait, undefined, { signal: read.deadline });
        // oxlint-disable-next-line no-await-in-loop -- Stop as soon as the publisher writes a pointer.
        const published = normalizePointer(await cacheRedis.get(key));
        if (published) {
          return published;
        }
      }
    }
    counter.add(1, { outcome: "deferred" });
    return null;
  }
  read.stage = "preview";
  const preview = story.image ? null : await resolveLinkEmbed(story.url);
  const link = story.image ?? preview?.imageUrl;
  read.stage = "download";
  const image = link && (await fetchEmbedImage(link));
  read.stage = "store";
  if (!image) {
    counter.add(1, { outcome: "unavailable" });
    await cacheRedis.set(key, "missing", "EX", 600);
    return null;
  }
  read.stage = "transform";
  let bytes: Buffer;
  try {
    bytes = await sharp(image.body, { limitInputPixels: 16_000_000 })
      .rotate()
      .resize(768, 768, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .timeout({ seconds: 3 })
      .toBuffer();
  } catch (error) {
    const cause = rejectedInput(error);
    if (!cause || read.deadline.aborted) {
      throw error;
    }
    counter.add(1, {
      outcome: "error",
      stage: "transform",
      cause,
      interactive: read.interactive,
    });
    // A delayed rejection must never replace a pointer published by a peer.
    read.stage = "store";
    await cacheRedis.set(key, "missing", "EX", 600, "NX");
    return null;
  }
  read.stage = "store";
  if (bytes.length > 196_608) {
    counter.add(1, { outcome: "oversize" });
    await cacheRedis.set(key, "missing", "EX", 600);
    return null;
  }
  const reference = `world:${digest(bytes)}`;
  await cacheRedis.set(`asm:thumbnail:${reference}`, bytes, "EX", 1800);
  await cacheRedis.set(key, reference, "EX", 1740);
  return reference;
}

function thumbnailSafetyInput(story: WorldStory, reference: string) {
  return mediaSafetyInput([reference], `${story.title}\n${story.summary}`);
}

async function assess(story: WorldStory, key: string, read: ThumbnailRead) {
  read.stage = "pointer";
  const reference =
    normalizePointer(await cacheRedis.get(key)) ??
    (await acquire(story, key, read));
  if (!reference || reference === "missing") {
    return null;
  }
  read.deadline.throwIfAborted();
  read.stage = "review";
  const input = thumbnailSafetyInput(story, reference);
  const verdicts = await externalMediaVerdicts([input], { enqueueLimit: 1 });
  let verdict = verdicts.get(input.key);
  if (read.interactive && !verdict) {
    // Poll only on a visible thumbnail request. The timeline itself never waits for inference.
    for (const wait of [180, 360, 720, 1200]) {
      // oxlint-disable-next-line no-await-in-loop -- Allow the shared queue to finish without duplicate inference.
      await delay(wait, undefined, { signal: read.deadline });
      // oxlint-disable-next-line no-await-in-loop -- Stop on the first definitive verdict.
      verdict = await cacheRedis.get(input.key);
      if (verdict) {
        break;
      }
    }
  }
  const outcome = verdict ? "withheld" : "pending";
  counter.add(1, { outcome: verdict === "safe" ? "safe" : outcome });
  if (verdict !== "safe" || !read.interactive) {
    return null;
  }
  read.stage = "verify";
  const bytes = await cacheRedis.getBuffer(`asm:thumbnail:${reference}`);
  if (
    !bytes ||
    bytes.length > 196_608 ||
    digest(bytes) !== reference.slice(6)
  ) {
    await cacheRedis.del(key);
    return null;
  }
  return bytes;
}

export function worldThumbnail(story: WorldStory, interactive = true) {
  const key = pointer(story);
  const taskKey = `${key}:${interactive}`;
  const existing = waiting.get(taskKey);
  if (existing) {
    return existing;
  }
  if (waiting.size >= 8) {
    return null;
  }
  // The warmer owns the download lock until the pointer is published. Wait for
  // it locally, then check the current verdict and bytes on the visible path.
  const warming = interactive && waiting.get(`${key}:false`);
  const deadline = AbortSignal.timeout(10_000);
  const read: ThumbnailRead = { deadline, interactive, stage: "warm" };
  const task = abortable(
    warming
      ? warming.then(() => assess(story, key, read))
      : assess(story, key, read),
    deadline
  )
    .catch(() => {
      counter.add(1, {
        outcome: "error",
        stage: read.stage,
        cause: deadline.aborted ? "deadline" : "exception",
        interactive,
      });
      return null;
    })
    .finally(() => waiting.delete(taskKey));
  waiting.set(taskKey, task);
  return task;
}

export async function worldImageStatuses(
  stories: WorldStory[]
): Promise<("ready" | "missing" | "unknown")[]> {
  if (!stories.length) {
    return [];
  }
  const deadline = AbortSignal.timeout(300);
  const cached = await abortable(
    cacheRedis.mget(...stories.map(pointer)),
    deadline
  ).catch(() => stories.map(() => null));
  const keys = cached.map((reference, index) =>
    reference && validReference.test(reference)
      ? thumbnailSafetyInput(stories[index], reference).key
      : null
  );
  const unique = [...new Set(keys.filter((key) => key !== null))];
  const verdicts = new Map<string, string | null>();
  if (unique.length && !deadline.aborted) {
    const values = await abortable(cacheRedis.mget(...unique), deadline).catch(
      () => []
    );
    for (const [index, value] of values.entries()) {
      verdicts.set(unique[index], value);
    }
  }
  return keys.map((key, index) => {
    const verdict = key && verdicts.get(key);
    if (verdict === "safe") {
      return "ready";
    }
    return verdict || cached[index] === "missing" ? "missing" : "unknown";
  });
}

// Advance through the shared inventory rather than retrying the same publisher's head.
export async function warmWorldThumbnails(stories: WorldStory[]) {
  if (!stories.length) {
    return;
  }
  // Editions arrive grouped by outlet. Interleave them so small publishers do not
  // wait behind thousands of entries in an earlier edition.
  const queues = new Map(sources.map((source) => [source, [] as WorldStory[]]));
  for (const story of stories) {
    queues.get(story.source)?.push(story);
  }
  const ordered: WorldStory[] = [];
  for (let row = 0; queues.size; row += 1) {
    for (const [source, queue] of queues) {
      if (row < queue.length) {
        ordered.push(queue[row]);
      } else {
        queues.delete(source);
      }
    }
  }
  if (!ordered.length) {
    return;
  }
  const offset = Number(await redis.incrby("asm:world:warm:offset", 12)) - 12;
  const slice = Array.from(
    { length: Math.min(ordered.length, 48) },
    (_, i) => ordered[(offset + i) % ordered.length]
  );
  const cached = await cacheRedis.mget(...slice.map(pointer));
  const candidates = slice
    .filter((_, i) => !normalizePointer(cached[i]))
    .slice(0, 12);
  async function warm() {
    for (let item = candidates.shift(); item; item = candidates.shift()) {
      // oxlint-disable-next-line no-await-in-loop -- Bound background transfers and decodes to two.
      await worldThumbnail(item, false);
    }
  }
  await Promise.all([warm(), warm()]);
}
