import { createHash } from "node:crypto";

import {
  mastodonSubjectKey,
  mastodonSubjectLimit,
} from "@asm/protocols/contracts";
import {
  mastodonDiscoveryInstances,
  mastodonInstance,
  mastodonInventoryFor,
  mastodonLocalId,
  readJsonBounded,
  retryAfterMs,
} from "@asm/protocols/discovery";
import type Redis from "ioredis";
import { z } from "zod";

import { fetchFederatedSubject } from "../reader/mastodon-read";
import { acceptedReference } from "./mastodon-status";
import { isPublicSubject } from "./public-sampling";

const minute = 60_000;
const seeds: readonly string[] = mastodonDiscoveryInstances;
const directoryKey = `${mastodonSubjectKey}:directory`;
const maxTargets = 320;
const nomination = z.object({
  origin: mastodonInstance,
  id: mastodonLocalId,
  proof: z.string().regex(/^[\da-f]{64}$/u),
  votes: z.number().int().min(2).max(seeds.length),
  observed: z.number().int(),
  published: z.number().int(),
  clip: z.boolean(),
});
export type SubjectNomination = z.infer<typeof nomination>;
const recentOriginal = z.object({
  in_reply_to_id: z.null(),
  in_reply_to_account_id: z.null(),
  created_at: z.iso.datetime({ offset: true }),
  // Do not spend verification slots on shapes the original cannot satisfy.
  tags: z.array(z.object({ name: z.string().max(80) })).max(8),
  media_attachments: z
    .array(z.object({ type: z.enum(["image", "video", "gifv"]) }))
    .max(4),
});

export function statusProof(uri: string) {
  return createHash("sha256").update(uri).digest("hex");
}

// Each cohort reads the same independently observed subject. A viewer's
// language, watch list and profile never enter the public sampling plan.
export function federatedPlan(
  stream: string[],
  editorial: string[],
  now: number
) {
  const tick = Math.floor(now / minute);
  const edition = [...new Set(editorial.filter(isPublicSubject))];
  const active = new Set(stream.filter(isPublicSubject));
  const shared = edition.filter((name) => active.has(name));
  const eligible = [...new Set([...edition, ...active])];
  const primary = shared.length ? shared : eligible;
  const focus = primary[tick % Math.ceil(Math.sqrt(primary.length))];
  if (!focus) {
    return [];
  }
  // Keep one corroborating cohort on shared subjects. The other gives
  // recurring turns to publisher subjects even when Jetstream is quiet.
  const recurring = edition.slice(0, Math.ceil(Math.sqrt(edition.length)));
  const wide = !recurring.length || tick % 3 === 2;
  let turn = tick;
  if (recurring.length) {
    turn = wide ? Math.floor(tick / 3) : tick - Math.floor(tick / 3);
  }
  const pool = wide ? eligible : recurring;
  const others = pool.filter((name) => name !== focus);
  const explore =
    others[turn % others.length] ??
    eligible.find((name) => name !== focus) ??
    focus;
  return seeds.map((issuer, index) => ({
    issuer,
    term:
      (index + tick) % seeds.length < Math.ceil(seeds.length / 2)
        ? focus
        : explore,
  }));
}

interface Report {
  issuer: string;
  term: string;
  rows: unknown[];
}

// A trend can nominate a host. Here agreement must cover a specific original,
// including the canonical actor path. Keep no remote account, text or media.
export function subjectNominations(reports: Report[], now: number) {
  const votes = new Map<
    string,
    { issuers: Set<string>; target: SubjectNomination }
  >();
  for (const { issuer, term, rows } of reports) {
    if (!seeds.includes(issuer)) {
      continue;
    }
    for (const value of rows.slice(0, 40)) {
      const row = recentOriginal.safeParse(value).data;
      if (!row || !row.tags.some(({ name }) => name.toLowerCase() === term)) {
        continue;
      }
      const published = Date.parse(row.created_at);
      if (published > now + 5000 || now - published >= 7 * 86_400_000) {
        continue;
      }
      const ref = acceptedReference(value, issuer);
      if (!ref) {
        continue;
      }
      const proof = statusProof(ref.uri);
      const current = votes.get(proof) ?? {
        issuers: new Set<string>(),
        target: {
          origin: ref.origin,
          id: ref.id,
          proof,
          votes: 0,
          observed: now,
          published,
          clip: row.media_attachments.some(
            ({ type }) => type === "video" || type === "gifv"
          ),
        },
      };
      current.issuers.add(issuer);
      current.target.votes = current.issuers.size;
      votes.set(proof, current);
    }
  }
  return [...votes.values()].flatMap(({ target }) =>
    target.votes >= 2 ? [target] : []
  );
}

export function subjectDirectory(
  raw: string | null,
  now: number,
  added: SubjectNomination[] = []
) {
  let prior: SubjectNomination[] = [];
  if (raw && raw.length < 200_000) {
    try {
      prior = z.array(nomination).max(maxTargets).parse(JSON.parse(raw));
    } catch {
      // One malformed snapshot cannot stop fresh independent observations.
    }
  }
  const unique = new Map<string, SubjectNomination>();
  for (const target of [...prior, ...added]) {
    if (
      now - target.observed < 24 * minute &&
      target.observed <= now + 5000 &&
      target.published <= now + 5000 &&
      now - target.published < 7 * 86_400_000
    ) {
      unique.set(`${target.origin}/${target.id}`, target);
    }
  }
  const score = (row: SubjectNomination) =>
    (Math.log1p(row.votes) * (row.clip ? 1.5 : 1)) /
    (1 + Math.max(0, now - row.published) / (6 * 60 * minute));
  return [...unique.values()]
    .toSorted((a, b) => score(b) - score(a) || b.observed - a.observed)
    .slice(0, maxTargets);
}

// A receiving server can keep nominating an original that the origin cannot
// verify. Let another corroborated proof compete after two answered misses.
// A new status from the same host starts with no penalty.
const missedProofs = new Map<string, { at: number; repeated: boolean }>();

export function observeSubjectProof(
  proof: string,
  verified: boolean,
  now: number
) {
  const prior = missedProofs.get(proof);
  missedProofs.delete(proof);
  if (verified) {
    return;
  }
  if (missedProofs.size >= maxTargets) {
    missedProofs.delete(missedProofs.keys().next().value ?? "");
  }
  missedProofs.set(proof, {
    at: now,
    repeated: Boolean(prior && now - prior.at < 5 * minute),
  });
}

export function subjectPriority(proof: string, now: number) {
  const prior = missedProofs.get(proof);
  return prior?.repeated && now - prior.at < 5 * minute ? 1 : 0;
}

export function targetOrigins(
  targets: SubjectNomination[],
  peers: string[],
  now = Date.now()
) {
  const existing = new Set([...peers, ...seeds]);
  const ordered = targets.toSorted(
    (a, b) => subjectPriority(a.proof, now) - subjectPriority(b.proof, now)
  );
  return [...new Set(ordered.map(({ origin }) => origin))]
    .filter((host) => !existing.has(host))
    .slice(0, mastodonSubjectLimit);
}

export async function sampleSubjects(
  redis: Pick<Redis, "get" | "set" | "eval">,
  shutdown: AbortSignal,
  stream: string[],
  editorial: string[],
  request = fetchFederatedSubject
) {
  const owner = crypto.randomUUID();
  const lock = `${directoryKey}:lease`;
  const plan = federatedPlan(stream, editorial, Date.now());
  if (!plan.length || (await redis.set(lock, owner, "EX", 50, "NX")) !== "OK") {
    const targets = subjectDirectory(await redis.get(directoryKey), Date.now());
    return { targets, sampled: 0, confirmed: 0, failed: 0 };
  }
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(6000)]);
  const pages = await Promise.allSettled(
    plan.map(async ({ issuer, term }) => {
      const pause = `${mastodonInventoryFor(issuer)}:pause`;
      if (await redis.get(pause)) {
        return;
      }
      const response = await request(issuer, term, signal);
      if (!response.ok) {
        await response.body?.cancel();
        let delay = 0;
        if (response.status === 429) {
          delay = retryAfterMs(response.headers.get("retry-after")) ?? 300_000;
        } else if ([401, 403].includes(response.status)) {
          delay = 900_000;
        }
        if (delay) {
          await redis.eval(
            "if redis.call('PTTL',KEYS[1])<tonumber(ARGV[1]) then redis.call('SET',KEYS[1],'1','PX',ARGV[1]) end",
            1,
            pause,
            delay
          );
        }
        throw new Error("Public sample unavailable");
      }
      const rows = z
        .array(z.unknown())
        .max(40)
        .parse(await readJsonBounded(response, 1024 * 1024, signal));
      return { issuer, term, rows };
    })
  );
  const reports = pages.flatMap((entry) =>
    entry.status === "fulfilled" && entry.value ? [entry.value] : []
  );
  const now = Date.now();
  const added = subjectNominations(reports, now);
  const targets = subjectDirectory(await redis.get(directoryKey), now, added);
  if (!shutdown.aborted) {
    await redis.eval(
      "if redis.call('GET',KEYS[1])==ARGV[1] then redis.call('SET',KEYS[2],ARGV[2],'EX',1440) end",
      2,
      lock,
      directoryKey,
      owner,
      JSON.stringify(targets)
    );
  }
  return {
    targets,
    sampled: reports.length,
    confirmed: added.length,
    failed: pages.filter((page) => page.status === "rejected").length,
  };
}
