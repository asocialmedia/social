import type { ExternalPost } from "@asm/protocols/contracts";
import {
  FEED_EVENTS_CHANNEL,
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
import {
  approvePublicSubjects,
  mastodonSubjectPages,
} from "../reader/mastodon-subjects";
import {
  directoryState,
  learnCreators,
  selectCreator,
} from "./creator-directory";
import { acceptRevision, fenceKeys, revisionArgs } from "./mastodon-fences";
import {
  normalizeMastodonStatus,
  mastodonAttachmentSources,
} from "./mastodon-status";
import {
  observeSubjectProof,
  statusProof,
  subjectPriority,
} from "./mastodon-subject-directory";
import type { SubjectNomination } from "./mastodon-subject-directory";
import type { OriginSampling } from "./origin-sampling";
import { crossNetworkSubjects } from "./public-sampling";

const tag = z.object({ name: z.string().regex(/^[\p{L}\p{N}_]{1,64}$/u) });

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

// Carry representatives of the least represented subjects first. Only
// identities are retained and every author must pass verification again.
function returningSubjects(posts: ExternalPost[]) {
  const groups = new Map<string, ExternalPost[]>();
  for (const post of posts) {
    const key = post.tags?.[0]?.toLowerCase() ?? "";
    const rows = groups.get(key) ?? [];
    rows.push(post);
    groups.set(key, rows);
  }
  const ordered = [...groups.values()].toSorted((a, b) => a.length - b.length);
  return [
    ordered.flatMap((rows) => rows.slice(0, 1)),
    ordered.flatMap((rows) => rows.slice(1)),
  ];
}

// Limit each input to one author per pass. A dense trend page cannot take
// every verification slot ahead of a fresh subject, clip or previous rotation.
export function verificationWindow(
  groups: readonly ExternalPost[][],
  limit = 40
) {
  const window: ExternalPost[] = [];
  for (let index = 0; index < limit; index += 1) {
    const before = window.length;
    for (const group of groups) {
      const candidate = group[index];
      if (candidate) {
        window.push(candidate);
        if (window.length === limit) {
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
  return Math.floor(now / (count > 10 ? 1000 : 2000)) % count;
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
    samplingDeferred: number;
    samplingTimeouts: number;
    newNominations: number;
    nominationUnanswered: number;
    nominationMissing: number;
    nominationRejected: number;
    nominationSuperseded: number;
    samplingRequests: number;
    deepTagRequests: number;
    sharedSubjects: number;
    sharedAuthors: number;
    sampledAuthors: number;
    sampledClips: number;
    carried: number;
    cancelled: boolean;
    directoryRead: boolean;
    directoryAuthors: number;
    extraVerified: number;
    nominated: number;
    confirmed: number;
  }) => void,
  plan?: {
    account?: string;
    local?: string[];
    global?: string[];
    editorial?: string[];
    sampler?: OriginSampling;
    peerPosition?: number;
    targets?: SubjectNomination[];
    exactOnly?: boolean;
    nominate?: (issuer: string, rows: unknown[]) => void;
  }
) {
  const started = Date.now();
  let backoff = 0;
  // A slow optional timeline must leave time for authoritative status checks.
  const sampling = AbortSignal.any([signal, AbortSignal.timeout(7000)]);
  let deepTagRequests = 0;
  const read = async (operation: MastodonRead, deadline = signal) => {
    const url = mastodonUrl(instance, operation);
    const page =
      operation.kind === "tag" ? mastodonSubjectPages(new URL(url)) : undefined;
    if (page) {
      deepTagRequests += 1;
    }
    const response = await request(page?.full ?? url, {
      headers: {
        accept: "application/json",
        "user-agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
      },
      redirect: "error",
      signal: deadline,
    });
    if (operation.kind === "public") {
      plan?.sampler?.timelineResponse(response.status, Date.now());
    }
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
  const accept = (rows: unknown[], clipsOnly = false) => {
    const observedAt = Date.now();
    const group: ExternalPost[] = [];
    groups.push(group);
    for (const value of rows) {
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
  const minute = Math.floor(started / 60_000);
  const peer = plan?.peerPosition !== undefined;
  const initial: MastodonRead[] = [{ kind: "trends", offset: 0 }];
  if (!peer) {
    initial.push({ kind: "tags" });
  }
  if (since && (plan?.sampler?.canReadTimeline(started) ?? true)) {
    initial.push({ kind: "public", since });
  }
  const origins: readonly MastodonInstance[] = mastodonDiscoveryInstances;
  const position = plan?.peerPosition ?? Math.max(0, origins.indexOf(instance));
  const rotation = crossNetworkSubjects(
    plan?.local ?? previous.flatMap((post) => post.tags ?? []),
    plan?.global ?? [],
    plan?.editorial ?? [],
    minute,
    position,
    previous.flatMap((post) => post.tags ?? [])
  );
  const { focus } = rotation;
  const selectedSubjects =
    plan?.sampler?.choose(rotation, started) ?? rotation.tags;
  const subjects = peer ? selectedSubjects.slice(0, 1) : selectedSubjects;
  const schedule = (names: string[]) => {
    if (peer) {
      return;
    }
    const deep = names.filter((name) =>
      plan?.sampler?.deeperPage(
        name.toLowerCase(),
        focus.includes(name.toLowerCase()),
        started
      )
    );
    approvePublicSubjects(instance, names, deep);
  };
  schedule(subjects);
  let sampledMedia = false;
  const requested = new Set<string>();
  let directoryRead = false;
  let directoryAuthors = 0;
  const refills: MastodonRead[] = [];
  if (!since && plan?.sampler?.canReadTimeline(started)) {
    refills.push({ kind: "public" });
  }
  const nextSample = (): MastodonRead | undefined => {
    if (plan?.exactOnly) {
      return;
    }
    const first = initial.shift();
    if (first) {
      return first;
    }
    const clipSubject = subjects[(minute + position) % subjects.length];
    if (!peer && videoActive && !sampledMedia && clipSubject) {
      sampledMedia = true;
      return {
        kind: "clips",
        tag: clipSubject,
      };
    }
    for (const name of subjects) {
      const key = name.toLowerCase();
      if (!requested.has(key)) {
        requested.add(key);
        return { kind: "tag", tag: name };
      }
    }
    if (!peer && plan?.account && !directoryRead) {
      directoryRead = true;
      return { kind: "posts", id: plan.account };
    }
    return refills.shift();
  };
  let samplingDeferred = 0;
  let samplingTimeouts = 0;
  const samples: { operation: MastodonRead; rows?: unknown[] }[] = [];
  const sample = async () => {
    while (!sampling.aborted) {
      if (backoff) {
        break;
      }
      const operation = nextSample();
      if (!operation) {
        break;
      }
      if (
        (peer || operation.kind === "clips") &&
        plan?.sampler &&
        !plan.sampler.canSample(operation.kind, started)
      ) {
        samplingDeferred += 1;
        continue;
      }
      const entry: (typeof samples)[number] = { operation };
      samples.push(entry);
      try {
        // oxlint-disable-next-line no-await-in-loop -- each slot starts its next read only after settling
        entry.rows = await read(operation, sampling);
      } catch (error) {
        if (
          !signal.aborted &&
          (sampling.aborted ||
            (error instanceof Error && error.name === "TimeoutError"))
        ) {
          samplingTimeouts += 1;
        }
        continue;
      }
      if (operation.kind === "tags") {
        const names = entry.rows.flatMap((item) => {
          const parsed = tag.safeParse(item);
          return parsed.success ? [parsed.data.name] : [];
        });
        const offset = minute % Math.max(1, names.length);
        const selected = [
          ...new Set([...names.slice(offset), ...names.slice(0, offset)]),
        ].slice(0, 2);
        schedule(selected);
        subjects.push(...selected);
      } else if (operation.kind === "trends" && operation.offset === 0) {
        accept(entry.rows);
        if (!peer) {
          plan?.nominate?.(instance, entry.rows);
        }
        if (!peer && entry.rows.length === 40 && authors.size < 8) {
          refills.push(
            { kind: "trends", offset: 40 },
            { kind: "trends", offset: 80 }
          );
        }
      }
    }
  };
  await Promise.all([sample(), sample()]);
  if (plan?.sampler && !signal.aborted && !backoff) {
    for (const kind of new Set(samples.map((entry) => entry.operation.kind))) {
      if (!peer && kind !== "clips") {
        continue;
      }
      plan.sampler.sampleResult(
        kind,
        samples.some(
          (entry) => entry.operation.kind === kind && entry.rows !== undefined
        ),
        started
      );
    }
  }
  let cursor: string | undefined;
  for (const { operation, rows } of samples) {
    if (
      !rows ||
      operation.kind === "tags" ||
      (operation.kind === "trends" && operation.offset === 0)
    ) {
      continue;
    }
    if (operation.kind === "public") {
      for (const row of rows) {
        const parsed = z.object({ id: mastodonLocalId }).safeParse(row);
        if (
          parsed.success &&
          (!cursor || BigInt(parsed.data.id) > BigInt(cursor))
        ) {
          cursor = parsed.data.id;
        }
      }
    }
    const before = authors.size;
    if (operation.kind === "posts") {
      accept(
        rows.filter(
          (row) =>
            typeof row === "object" &&
            row !== null &&
            "account" in row &&
            typeof row.account === "object" &&
            row.account !== null &&
            "id" in row.account &&
            row.account.id === operation.id
        )
      );
      directoryAuthors += authors.size - before;
    } else {
      accept(rows, operation.kind === "clips");
      if (operation.kind === "tag") {
        plan?.sampler?.record(
          operation.tag.toLowerCase(),
          authors.size - before,
          started,
          rows.length
        );
      }
    }
  }
  const sampledClips = [...posts.values()].filter(
    (post) => post.media[0]?.type === "video"
  ).length;
  // Revalidate recent originals from previous rotations alongside new topics.
  // Reuse identities only. Every body and count must come from this round's batch.
  const now = Date.now();
  const carry: ExternalPost[] = [];
  for (const post of plan?.exactOnly ? [] : previous) {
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
  // A deeper subject page can otherwise fill every turn with older hits.
  // Keep the best clip or trend first, then the freshest remaining author.
  const freshGroups = groups.map((group) => {
    const ranked = uniqueAuthors(group).toSorted(compare);
    const [first, ...rest] = ranked;
    if (!first || rest.length < 2) {
      return ranked;
    }
    let newest = first;
    for (const post of rest) {
      if (Date.parse(post.createdAt) > Date.parse(newest.createdAt)) {
        newest = post;
      }
    }
    return newest === first
      ? ranked
      : [first, newest, ...rest.filter((post) => post !== newest)];
  });
  // Revalidate authors in corroborated subjects alongside emerging ones.
  // Each author belongs to one lane and still consumes one verification slot.
  const priority = new Map<string, ExternalPost[]>();
  const rest: ExternalPost[] = [];
  for (const post of others) {
    const term = post.tags
      ?.find((name) => focus.includes(name.toLowerCase()))
      ?.toLowerCase();
    if (!term) {
      rest.push(post);
      continue;
    }
    const group = priority.get(term) ?? [];
    group.push(post);
    priority.set(term, group);
  }
  const limit = plan ? mastodonOriginLimit : 40;
  const selectedPosts = verificationWindow(
    [
      ...freshGroups,
      returningClips,
      ...priority.values(),
      ...returningSubjects(rest),
    ],
    peer ? 20 : limit
  );
  // Reserve room for exact public nominations inside the same request budget.
  // The receiving server's local IDs and cached representations are never used.
  const slots = new Map<string, string>();
  const priorIds = new Set(previous.map((post) => post.reading?.statusId));
  const targets = (plan?.targets ?? []).filter(
    (target) => target.origin === instance
  );
  // Give fresh proofs priority over repeatedly rejected nominations.
  const proofPriority = (proof: string) =>
    plan?.exactOnly ? subjectPriority(proof, now) : 0;
  for (const target of targets.toSorted(
    (a, b) =>
      proofPriority(a.proof) - proofPriority(b.proof) ||
      Number(priorIds.has(a.id)) - Number(priorIds.has(b.id))
  )) {
    if (slots.size >= (plan?.exactOnly ? 20 : 10)) {
      break;
    }
    slots.set(target.id, target.proof);
  }
  const nominated = new Set(slots.keys());
  for (const post of selectedPosts) {
    if (slots.size >= (peer ? 20 : limit)) {
      break;
    }
    const id = mastodonLocalId.parse(post.reading?.statusId);
    if (!slots.has(id)) {
      slots.set(id, statusProof(post.id));
    }
  }
  const requestedIds = [...slots.keys()];
  const batches = Array.from(
    { length: Math.ceil(requestedIds.length / 20) },
    (_, index) => requestedIds.slice(index * 20, (index + 1) * 20)
  );
  const clips = new Map<string, string>();
  const verified = new Map<string, ExternalPost>();
  const answered = new Set<string>();
  const returned = new Set<string>();
  const verifying = Date.now();
  const checks = await Promise.allSettled(
    (backoff || signal.aborted ? [] : batches).map(async (ids) => {
      const rows = await read({ kind: "batch", ids });
      const expected = new Set(ids);
      if (rows.length > ids.length) {
        throw new Error("Invalid Mastodon hydration batch");
      }
      for (const id of ids) {
        answered.add(id);
      }
      const at = Date.now();
      for (const row of rows) {
        if (
          row &&
          typeof row === "object" &&
          "id" in row &&
          typeof row.id === "string" &&
          expected.has(row.id)
        ) {
          returned.add(row.id);
        }
        const post = normalizeMastodonStatus(row, at, instance);
        if (
          !post ||
          !post.reading?.statusId ||
          !expected.has(post.reading.statusId) ||
          slots.get(post.reading.statusId) !== statusProof(post.id) ||
          at - Date.parse(post.createdAt) >= maxAgeMs
        ) {
          continue;
        }
        const prior = verified.get(post.reading.statusId) ?? posts.get(post.id);
        if (!prior || Date.parse(post.revision) >= Date.parse(prior.revision)) {
          verified.set(post.reading.statusId, post);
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
  const samplingFailures = samples.filter((entry) => !entry.rows).length;
  const verificationFailures = checks.filter(
    (entry) => entry.status === "rejected"
  ).length;
  const accepted = new Map<string, ExternalPost>();
  for (const id of requestedIds) {
    const post = verified.get(id);
    if (post) {
      const prior = accepted.get(post.author.id);
      if (!prior || compare(post, prior) < 0) {
        accepted.set(post.author.id, post);
      }
    }
  }
  const items = [...accepted.values()];
  const confirmed = new Set(items.map((post) => post.id));
  // Account for each verification slot once without logging status or author IDs.
  const outcomes = {
    nominationUnanswered: 0,
    nominationMissing: 0,
    nominationRejected: 0,
    nominationSuperseded: 0,
  };
  for (const id of nominated) {
    const post = verified.get(id);
    const proof = slots.get(id);
    if (plan?.exactOnly && proof && answered.has(id) && !signal.aborted) {
      observeSubjectProof(proof, Boolean(post), now);
    }
    if (!answered.has(id)) {
      outcomes.nominationUnanswered += 1;
    } else if (!returned.has(id)) {
      outcomes.nominationMissing += 1;
    } else if (!post) {
      outcomes.nominationRejected += 1;
    } else if (!confirmed.has(post.id)) {
      outcomes.nominationSuperseded += 1;
    }
  }
  observe?.({
    nominated: nominated.size,
    ...outcomes,
    confirmed: items.filter((post) =>
      nominated.has(post.reading?.statusId ?? "")
    ).length,
    samplingMs: verifying - started,
    verificationMs: Date.now() - verifying,
    selected: slots.size,
    clips: items.filter((post) => post.media[0]?.type === "video").length,
    verificationFailures,
    samplingFailures,
    samplingDeferred,
    samplingTimeouts,
    newNominations: [...nominated].filter((id) => !priorIds.has(id)).length,
    samplingRequests: samples.length,
    deepTagRequests,
    sharedSubjects: focus.length,
    sharedAuthors: selectedPosts.filter((post) =>
      post.tags?.some((name) => focus.includes(name.toLowerCase()))
    ).length,
    sampledAuthors: authors.size,
    sampledClips,
    carried: returning.filter((post) => confirmed.has(post.id)).length,
    cancelled: signal.aborted,
    directoryRead,
    directoryAuthors,
    extraVerified: items.slice(40).length,
  });
  const complete =
    checks.length === batches.length &&
    checks.every((check) => check.status === "fulfilled");
  return {
    ...(directoryRead && plan?.account ? { attempted: plan.account } : {}),
    ...(clips.size ? { clips } : {}),
    ...(cursor && complete ? { cursor } : {}),
    backoff,
    items,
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
    previous: readonly ExternalPost[],
    account?: string,
    local?: string[]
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
      // 5 s verification attempt, with a margin for Redis and parsing.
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
      const since = mastodonLocalId.safeParse(await redis.get(cursorKey)).data;
      const directoryKey = `${inventory}:creators:v1`;
      const [previous, rawDirectory] = await Promise.all([
        readMastodonInventory(redis, inventory),
        redis.get(directoryKey).catch(() => null),
      ]);
      const directory = directoryState(rawDirectory, Date.now());
      const prior = previousCandidates(previous);
      const snapshot = await read(
        signal,
        since,
        prior,
        selectCreator(directory, Date.now())?.id,
        directory
          .toSorted(
            (a, b) =>
              Number(b.endorsed) - Number(a.endorsed) ||
              b.publications - a.publications
          )
          .map((row) => row.topic)
          .filter(Boolean)
          .slice(0, 128)
      );
      const { items, failed, backoff, cursor, clips } = snapshot;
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
local directory={}
local sources=cjson.decode(ARGV[#ARGV-1])
redis.call('DEL',KEYS[6])
for i=7,#KEYS,3 do
 if accept(i,ARGV[i-1],ARGV[i]) then
  local post=cjson.decode(ARGV[i+1])
  if #rows<${legacyMastodonOriginLimit} then
   table.insert(rows,ARGV[i+1])
  else
   local bucket=#overflow<16 and overflow or directory
   table.insert(bucket,{id=post.id,actor=post.author.id,revision=post.revision,version=ARGV[i-1],raw=ARGV[i+1]})
  end
  remember(KEYS[2],post.id,ARGV[#ARGV])
  for index,url in ipairs(sources[1+(i-7)/3]) do
   if url~='' then redis.call('HSET',KEYS[6],post.media[index].url,url) end
  end
 end
end
if #overflow>0 then redis.call('HSET',KEYS[6],'overflow',cjson.encode(overflow)) end
if #directory>0 then redis.call('HSET',KEYS[6],'directory',cjson.encode(directory)) end
redis.call('EXPIRE',KEYS[6],90)
if ARGV[4]~='' then redis.call('SET',KEYS[3],ARGV[4],'EX',3600) end
redis.call('SET',KEYS[2],'['..table.concat(rows,',')..']','EX',90)
return #rows+#overflow+#directory+1`,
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
        // Learn only from a successful, fenced publication. Directory loss
        // is harmless and must not turn a completed refresh into an outage.
        if (count > 1 && !backoff) {
          const current = previousCandidates(
            await readMastodonInventory(redis, inventory).catch(() => null)
          );
          const known = new Map(prior.map((post) => [post.id, post.revision]));
          const added = current.some(
            (post) => known.get(post.id) !== post.revision
          );
          const learned = learnCreators(
            directory,
            current,
            Date.now(),
            "attempted" in snapshot ? snapshot.attempted : undefined
          );
          if (current.length) {
            await redis
              .eval(
                `if redis.call('GET',KEYS[1])~=ARGV[1] or (redis.call('GET',KEYS[2]) or '0')~=ARGV[2] then return 0 end
redis.call('SET',KEYS[3],ARGV[3],'EX',86400)
if ARGV[4]=='1' then redis.call('PUBLISH',ARGV[5],ARGV[6]) end
return 1`,
                3,
                leaseKey,
                `${inventory}:generation`,
                directoryKey,
                owner,
                generation,
                JSON.stringify(learned),
                Number(added),
                FEED_EVENTS_CHANNEL,
                JSON.stringify({ source: "mastodon" })
              )
              .catch(() => null);
          }
        }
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
