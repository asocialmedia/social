import type { ExternalPost } from "@asm/protocols/contracts";
import {
  mastodonInventoryFor,
  mastodonOriginLimit,
  legacyMastodonOriginLimit,
  readMastodonInventory,
  mastodonDiscoveryInstances,
  mastodonPostSchema,
  isExternalTrendingPost,
  externalTrendingMomentum,
  mastodonLocalId,
  readJsonBounded,
  retryAfterMs,
} from "@asm/protocols/discovery";
import type { MastodonInstance } from "@asm/protocols/discovery";
import type Redis from "ioredis";
import { z } from "zod";

import { mastodonUrl, fetchMastodon } from "../reader/mastodon-read";
import type { MastodonRead } from "../reader/mastodon-read";
import { acceptRevision, fenceKeys, revisionArgs } from "./mastodon-fences";
import {
  normalizeMastodonStatus,
  mastodonAttachmentSources,
} from "./mastodon-status";

const tag = z.object({ name: z.string().regex(/^[\p{L}\p{N}_]{1,64}$/u) });

// Sample the same public subjects for all readers. The minute and origin are the
// only inputs, so neither the choice nor timing of a tag can reveal a profile.
// The third column uses one of the two rotating trend slots when available.
// Shorter gaps help sparse topics whose authors seldom appear in global trends.
const publicSubjects = [
  ["photography", "programming", "illustration"],
  ["art", "science", "anime"],
  ["music", "opensource", "manga"],
  ["gaming", "nature", "fanart"],
  ["anime", "technology", "pixelart"],
  ["books", "linux", "manga"],
  ["movies", "space", "indiedev"],
  ["gamedev", "travel", "anime"],
  ["manga", "design", "animation"],
] as const;
function scheduledSubjects(instance: MastodonInstance, minute: number) {
  const origins: readonly MastodonInstance[] = mastodonDiscoveryInstances;
  const position = origins.indexOf(instance);
  if (position === -1) {
    return [];
  }
  const slot = (minute + position * 2) % publicSubjects.length;
  return publicSubjects[slot] ?? [];
}

function publicTags(
  instance: MastodonInstance,
  minute: number,
  trends: string[]
) {
  const subjects = scheduledSubjects(instance, minute);
  if (!subjects.length) {
    return [];
  }
  // Read the less frequent subject before the optional tail of the batch.
  const slots =
    trends.length === 2
      ? [subjects[2], subjects[0], subjects[1]]
      : subjects.slice(0, 2);
  const names = new Map<string, string>();
  for (const name of [...slots, ...trends]) {
    const key = name.toLowerCase();
    if (!names.has(key)) {
      names.set(key, name);
    }
  }
  return [...names.values()].slice(0, 2 + trends.length);
}

const maxAgeMs = 7 * 86_400_000;
const recentSnapshot = z.array(mastodonPostSchema).max(mastodonOriginLimit);
function previousCandidates(raw: string | null) {
  if (!raw || raw.length > 512_000) {
    return [];
  }
  try {
    return recentSnapshot.parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

function endorsedClip(post: ExternalPost) {
  return (
    post.media[0]?.type === "video" &&
    ((post.upstreamCounts.likes ?? 0) > 0 ||
      (post.upstreamCounts.reposts ?? 0) > 0)
  );
}

// Keep two independent authors per recent subject in contention. Include
// the current rotation so a failed tag read cannot evict both originals.
// Only IDs carry forward. The batch must confirm each before publication.
function returningSubjects(
  posts: ExternalPost[],
  instance: MastodonInstance,
  minute: number
) {
  const remaining = new Set(posts);
  const groups: ExternalPost[][] = [];
  const subjects = new Set(
    [1, 2, 0].flatMap((age) => scheduledSubjects(instance, minute - age))
  );
  for (const name of subjects) {
    const representatives: ExternalPost[] = [];
    for (const post of remaining) {
      if (post.tags?.some((tagName) => tagName.toLowerCase() === name)) {
        representatives.push(post);
        remaining.delete(post);
        if (representatives.length === 2) {
          break;
        }
      }
    }
    if (representatives.length) {
      groups.push(representatives);
    }
  }
  return [...groups, [...remaining]];
}

function localTimeline(instance: MastodonInstance) {
  return instance === "fosstodon.org" || instance === "mastodon.world";
}

// Limit each input to one author per pass. A dense trend page cannot take
// every verification slot ahead of a fresh subject, clip or previous rotation.
export function verificationWindow(groups: readonly ExternalPost[][]) {
  const window: ExternalPost[] = [];
  for (let index = 0; index < mastodonOriginLimit; index += 1) {
    const before = window.length;
    for (const group of groups) {
      const candidate = group[index];
      if (candidate) {
        window.push(candidate);
        if (window.length === mastodonOriginLimit) {
          return window;
        }
      }
    }
    if (before === window.length) {
      break;
    }
  }
  return window;
}

// Spread background bursts across the existing one-second heartbeat.
// Each per-origin lease still controls admission across replicas.
export function mastodonRefreshSlot(now: number, count: number) {
  return Math.floor(now / 2000) % count;
}

export async function mastodonCandidates(
  signal: AbortSignal,
  request: (
    url: string,
    init: RequestInit
  ) => Promise<Response> = fetchMastodon,
  instance: MastodonInstance = "mastodon.social",
  since?: string,
  videoActive = false,
  previous: readonly ExternalPost[] = [],
  observe?: (stats: {
    samplingMs: number;
    verificationMs: number;
    selected: number;
    clips: number;
    verificationFailures: number;
    samplingFailures: number;
    cancelled: boolean;
  }) => void
) {
  const started = Date.now();
  let backoff = 0;
  // A slow optional timeline must leave time for authoritative status checks.
  const sampling = AbortSignal.any([signal, AbortSignal.timeout(7000)]);
  const read = async (operation: MastodonRead, deadline = signal) => {
    const response = await request(mastodonUrl(instance, operation), {
      headers: {
        accept: "application/json",
        "user-agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
      },
      redirect: "error",
      signal: deadline,
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        backoff = Math.max(backoff, 15 * 60_000);
      } else if (response.status === 429) {
        backoff = Math.max(
          backoff,
          retryAfterMs(response.headers.get("retry-after")) ?? 300_000
        );
      }
      await response.body?.cancel();
      throw new Error("Mastodon source unavailable");
    }
    return z
      .array(z.unknown())
      .max(40)
      .parse(await readJsonBounded(response, 1024 * 1024, deadline));
  };
  const posts = new Map<string, ExternalPost>();
  const authors = new Set<string>();
  const groups: ExternalPost[][] = [];
  const accept = (
    result: PromiseSettledResult<unknown[]>,
    clipsOnly = false
  ) => {
    if (result.status !== "fulfilled") {
      return;
    }
    const observedAt = Date.now();
    const group: ExternalPost[] = [];
    groups.push(group);
    for (const value of result.value) {
      const post = normalizeMastodonStatus(value, observedAt, instance);
      if (
        !post ||
        (clipsOnly && post.media[0]?.type !== "video") ||
        observedAt - Date.parse(post.createdAt) >= maxAgeMs
      ) {
        continue;
      }
      const existing = posts.get(post.id);
      if (!existing) {
        group.push(post);
      }
      if (
        !existing ||
        Date.parse(post.revision) > Date.parse(existing.revision)
      ) {
        posts.set(post.id, post);
      }
      authors.add(post.author.id);
    }
  };
  const [trends, tags] = await Promise.allSettled([
    read({ kind: "trends", offset: 0 }, sampling),
    read({ kind: "tags" }, sampling),
  ]);
  accept(trends);
  const names =
    tags.status === "fulfilled"
      ? tags.value.flatMap((item) => {
          const parsed = tag.safeParse(item);
          return parsed.success ? [parsed.data.name] : [];
        })
      : [];
  const minute = Math.floor(Date.now() / 60_000);
  const offset = minute % Math.max(1, names.length);
  const selected = [
    ...new Set([...names.slice(offset), ...names.slice(0, offset)]),
  ].slice(0, 2);
  const paths: MastodonRead[] = [];
  for (const name of publicTags(instance, minute, selected)) {
    paths.push({ kind: "tag", tag: name });
  }
  if (videoActive) {
    const rotation = ["animation", "gamedev", "video"] as const;
    const origins: readonly MastodonInstance[] = mastodonDiscoveryInstances;
    const slot = minute + Math.max(0, origins.indexOf(instance));
    paths.unshift({
      kind: "clips",
      tag: rotation[slot % rotation.length] ?? "animation",
    });
  }
  // Most globally trending rows come from other instances. Only scan further
  // when local public authors are scarce and upstream returned a full page.
  if (
    trends.status === "fulfilled" &&
    trends.value.length === 40 &&
    authors.size < 8
  ) {
    paths.push({ kind: "trends", offset: 40 }, { kind: "trends", offset: 80 });
  }
  if (localTimeline(instance)) {
    paths.unshift({ kind: "public", since });
  }
  const extra: PromiseSettledResult<unknown[]>[] = [];
  for (let offsetIndex = 0; offsetIndex < paths.length; offsetIndex += 2) {
    if (backoff || sampling.aborted) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- settle each pair before spending more of this origin's budget.
    const pair = await Promise.allSettled(
      paths
        .slice(offsetIndex, offsetIndex + 2)
        .map((path) => read(path, sampling))
    );
    extra.push(...pair);
  }
  const timeline = paths[0]?.kind === "public" ? extra[0] : undefined;
  let cursor: string | undefined;
  if (timeline?.status === "fulfilled") {
    for (const row of timeline.value) {
      const parsed = z.object({ id: mastodonLocalId }).safeParse(row);
      if (
        parsed.success &&
        (!cursor || BigInt(parsed.data.id) > BigInt(cursor))
      ) {
        cursor = parsed.data.id;
      }
    }
  }
  for (const [index, page] of extra.entries()) {
    accept(page, paths[index]?.kind === "clips");
  }
  // Revalidate recent originals from previous rotations alongside new topics.
  // Reuse identities only. Every body and count must come from this round's batch.
  const now = Date.now();
  const carry: ExternalPost[] = [];
  for (const post of previous) {
    if (
      post.reading?.instance !== instance ||
      !post.author.id.startsWith(`https://${instance}/`) ||
      post.countersObservedAt === undefined ||
      post.countersObservedAt > now + 5000 ||
      now - post.countersObservedAt >= 90_000 ||
      now - Date.parse(post.createdAt) >= maxAgeMs
    ) {
      continue;
    }
    const existing = posts.get(post.id);
    if (!existing) {
      // An old popular status must not keep replacing its author's new work.
      // Endorsed clips still compete when the public video sampler is active.
      if (authors.has(post.author.id) && !(videoActive && endorsedClip(post))) {
        continue;
      }
      carry.push(post);
    }
    if (
      !existing ||
      Date.parse(post.revision) > Date.parse(existing.revision)
    ) {
      posts.set(post.id, post);
    }
  }

  // Decide which original to check only after seeing every source. A trend
  // or a quiet clip from the same author cannot hide an endorsed Gust.
  const momentum = (post: ExternalPost) =>
    externalTrendingMomentum(
      post.upstreamCounts,
      (now - Date.parse(post.createdAt)) / 3_600_000
    );
  const compare = (a: ExternalPost, b: ExternalPost) =>
    (videoActive ? Number(endorsedClip(b)) - Number(endorsedClip(a)) : 0) ||
    Number(isExternalTrendingPost(b)) - Number(isExternalTrendingPost(a)) ||
    momentum(b) - momentum(a) ||
    Date.parse(b.createdAt) - Date.parse(a.createdAt);
  const winners = new Map<string, ExternalPost>();
  for (const post of posts.values()) {
    const current = winners.get(post.author.id);
    if (!current || compare(post, current) < 0) {
      winners.set(post.author.id, post);
    }
  }
  const uniqueAuthors = (rows: ExternalPost[]) =>
    rows.flatMap((post) => {
      const winner = winners.get(post.author.id);
      return winner?.id === post.id ? [winner] : [];
    });
  const returning = uniqueAuthors(carry).toSorted(compare);
  const returningClips = videoActive
    ? returning.filter((post) => post.media[0]?.type === "video").slice(0, 3)
    : [];
  const others = returning.filter((post) => !returningClips.includes(post));
  const selectedPosts = verificationWindow([
    ...groups.map((group) => uniqueAuthors(group).toSorted(compare)),
    returningClips,
    ...returningSubjects(others, instance, minute),
  ]);
  const batches = [selectedPosts.slice(0, 20), selectedPosts.slice(20)].filter(
    (group) => group.length
  );
  const clips = new Map<string, string>();
  const verified = new Map<string, ExternalPost>();
  const verifying = Date.now();
  const checks = await Promise.allSettled(
    (backoff || signal.aborted ? [] : batches).map(async (group) => {
      const ids = group.map((post) =>
        mastodonLocalId.parse(post.reading?.statusId)
      );
      const rows = await read({ kind: "batch", ids });
      const expected = new Set(group.map((post) => post.id));
      if (rows.length > ids.length) {
        throw new Error("Invalid Mastodon hydration batch");
      }
      const at = Date.now();
      for (const row of rows) {
        const post = normalizeMastodonStatus(row, at, instance);
        if (
          !post ||
          !expected.has(post.id) ||
          at - Date.parse(post.createdAt) >= maxAgeMs
        ) {
          continue;
        }
        const prior = verified.get(post.id) ?? posts.get(post.id);
        if (prior && Date.parse(post.revision) >= Date.parse(prior.revision)) {
          verified.set(post.id, post);
          const sources = mastodonAttachmentSources(row);
          for (const [index, media] of post.media.entries()) {
            const url = sources[index];
            if (url) {
              clips.set(media.url, url);
            }
          }
        }
      }
    })
  );
  const samplingFailures = [trends, tags, ...extra].filter(
    (entry) => entry.status === "rejected"
  ).length;
  const verificationFailures = checks.filter(
    (entry) => entry.status === "rejected"
  ).length;
  observe?.({
    samplingMs: verifying - started,
    verificationMs: Date.now() - verifying,
    selected: selectedPosts.length,
    clips: [...verified.values()].filter(
      (post) => post.media[0]?.type === "video"
    ).length,
    verificationFailures,
    samplingFailures,
    cancelled: signal.aborted,
  });
  const complete =
    checks.length === batches.length &&
    checks.every((check) => check.status === "fulfilled");
  return {
    ...(clips.size ? { clips } : {}),
    ...(cursor && complete ? { cursor } : {}),
    backoff,
    items: selectedPosts.flatMap((post) => verified.get(post.id) ?? []),
    failed: samplingFailures + verificationFailures,
  };
}

// An expiring owner doubles as the minimum interval across replicas. Replace
// the entire small snapshot so removals and changed visibility age out.
export function createMastodonRefresh(
  redis: Pick<Redis, "set" | "eval" | "get">,
  shutdown: AbortSignal,
  report: (accepted: number, failed: number) => void,
  read: (
    signal: AbortSignal,
    since: string | undefined,
    previous: readonly ExternalPost[]
  ) => ReturnType<typeof mastodonCandidates>,
  instance: MastodonInstance = "mastodon.social",
  reconcile?: (signal: AbortSignal, owner: string) => Promise<void>
) {
  const inventory = mastodonInventoryFor(instance);
  const leaseKey = `${inventory}:lease`;
  const cursorKey = `${inventory}:cursor`;
  let next = 0;
  return async () => {
    if (shutdown.aborted || Date.now() < next) {
      return;
    }
    const owner = crypto.randomUUID();
    try {
      if ((await redis.set(leaseKey, owner, "EX", 60, "NX")) !== "OK") {
        return;
      }
      next = Date.now() + 60_000;
      // Allow 2.5 s for reconciliation, 7 s for sampling and a separate
      // 3.5 s verification attempt, with a margin for Redis and parsing.
      const signal = AbortSignal.any([shutdown, AbortSignal.timeout(14_000)]);
      if (await redis.get(`${inventory}:pause`)) {
        return;
      }
      if (reconcile) {
        await reconcile(signal, owner);
        if (signal.aborted || (await redis.get(`${inventory}:pause`))) {
          return;
        }
      }
      const generation = (await redis.get(`${inventory}:generation`)) ?? "0";
      const since = localTimeline(instance)
        ? mastodonLocalId.safeParse(await redis.get(cursorKey)).data
        : undefined;
      const { items, failed, backoff, cursor, clips } = await read(
        signal,
        since,
        previousCandidates(await readMastodonInventory(redis, inventory))
      );
      // Cancellation vetoes publication, but the current owner still owes the server its pause.
      const cancelled = signal.aborted;
      // Keep the published array inside the reader's size guard even for long galleries.
      let bytes = 2;
      const args: (string | number)[] = [];
      const eligible: ExternalPost[] = [];
      for (const post of cancelled ? [] : items) {
        const serialized = JSON.stringify(post);
        const size = Buffer.byteLength(serialized) + 1;
        if (bytes + size <= 512_000) {
          eligible.push(post);
          bytes += size;
          args.push(...revisionArgs(post), serialized);
        }
      }
      const keys = eligible.flatMap(fenceKeys);
      const sources = eligible.map((post) =>
        post.media.map((media) => clips?.get(media.url) ?? "")
      );
      const count = await redis.eval(
        `
${acceptRevision}
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
if tonumber(ARGV[2])>0 then redis.call('PEXPIRE',KEYS[1],math.max(60000,tonumber(ARGV[2]))) end
if tonumber(ARGV[2])>redis.call('PTTL',KEYS[5]) and tonumber(ARGV[2])>0 then redis.call('SET',KEYS[5],'1','PX',ARGV[2]) end
if ARGV[3]=='cancelled' or (redis.call('GET',KEYS[4]) or '0')~=ARGV[5] then return -1 end
local rows={}
local overflow={}
local sources=cjson.decode(ARGV[#ARGV-1])
redis.call('DEL',KEYS[6])
for i=7,#KEYS,3 do
 if accept(i,ARGV[i-1],ARGV[i]) then
  local post=cjson.decode(ARGV[i+1])
  if #rows<${legacyMastodonOriginLimit} then
   table.insert(rows,ARGV[i+1])
  else
   table.insert(overflow,{id=post.id,actor=post.author.id,revision=post.revision,version=ARGV[i-1],raw=ARGV[i+1]})
  end
  remember(KEYS[2],post.id,ARGV[#ARGV])
  for index,url in ipairs(sources[1+(i-7)/3]) do
   if url~='' then redis.call('HSET',KEYS[6],post.media[index].url,url) end
  end
 end
end
if #overflow>0 then redis.call('HSET',KEYS[6],'overflow',cjson.encode(overflow)) end
redis.call('EXPIRE',KEYS[6],90)
if ARGV[4]~='' then redis.call('SET',KEYS[3],ARGV[4],'EX',3600) end
redis.call('SET',KEYS[2],'['..table.concat(rows,',')..']','EX',90)
return #rows+#overflow+1`,
        6 + keys.length,
        leaseKey,
        inventory,
        cursorKey,
        `${inventory}:generation`,
        `${inventory}:pause`,
        `${inventory}:clips`,
        ...keys,
        owner,
        backoff,
        cancelled ? "cancelled" : "publish",
        cursor ?? "",
        generation,
        ...args,
        JSON.stringify(sources),
        Date.now()
      );
      if (typeof count === "number" && count > 0) {
        report(count - 1, failed);
      } else if (count === -1 && !shutdown.aborted) {
        report(0, Math.max(1, failed));
      }
    } catch {
      if (!shutdown.aborted) {
        report(0, 1);
      }
    }
  };
}
