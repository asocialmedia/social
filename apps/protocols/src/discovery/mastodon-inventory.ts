import type { ExternalPost } from "@asm/protocols/contracts";
import {
  mastodonInventoryFor,
  mastodonLocalId,
  readJsonBounded,
  retryAfterMs,
} from "@asm/protocols/discovery";
import type { MastodonInstance } from "@asm/protocols/discovery";
import type Redis from "ioredis";
import { z } from "zod";

import { mastodonUrl, fetchMastodon } from "../reader/mastodon-read";
import type { MastodonRead } from "../reader/mastodon-read";
import { normalizeMastodonStatus } from "./mastodon-status";

const tag = z.object({ name: z.string().regex(/^[\p{L}\p{N}_]{1,64}$/u) });

// No profile terms, cookies or viewer identifiers leave the coordinator.
// Follow a rotating pair of public trending tags for recent, lower-volume posts.
export async function mastodonCandidates(
  signal: AbortSignal,
  request: (
    url: string,
    init: RequestInit
  ) => Promise<Response> = fetchMastodon,
  instance: MastodonInstance = "mastodon.social",
  since?: string
) {
  let backoff = 0;
  const read = async (operation: MastodonRead) => {
    const response = await request(mastodonUrl(instance, operation), {
      headers: {
        accept: "application/json",
        "user-agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
      },
      redirect: "error",
      signal,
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
      .parse(await readJsonBounded(response, 1024 * 1024, signal));
  };
  const posts = new Map<string, ExternalPost>();
  const authors = new Set<string>();
  const accept = (result: PromiseSettledResult<unknown[]>) => {
    if (result.status !== "fulfilled") {
      return;
    }
    const observedAt = Date.now();
    for (const value of result.value) {
      const post = normalizeMastodonStatus(value, observedAt, instance);
      if (!post || authors.has(post.author.id)) {
        continue;
      }
      posts.set(post.id, post);
      authors.add(post.author.id);
    }
  };
  const [trends, tags] = await Promise.allSettled([
    read({ kind: "trends", offset: 0 }),
    read({ kind: "tags" }),
  ]);
  accept(trends);
  const names =
    tags.status === "fulfilled"
      ? tags.value.flatMap((item) => {
          const parsed = tag.safeParse(item);
          return parsed.success ? [parsed.data.name] : [];
        })
      : [];
  const offset = Math.floor(Date.now() / 60_000) % Math.max(1, names.length);
  const selected = [
    ...new Set([...names.slice(offset), ...names.slice(0, offset)]),
  ].slice(0, 2);
  const paths: MastodonRead[] = selected.map((name) => ({
    kind: "tag",
    tag: name,
  }));
  // Most globally trending rows come from other instances. Only scan further
  // when local public authors are scarce and upstream returned a full page.
  if (
    trends.status === "fulfilled" &&
    trends.value.length === 40 &&
    posts.size < 8
  ) {
    paths.push({ kind: "trends", offset: 40 }, { kind: "trends", offset: 80 });
  }
  // Only Fosstodon offers an anonymous local timeline among the reviewed instances.
  if (instance === "fosstodon.org") {
    paths.unshift({ kind: "public", since });
  }
  const extra = await Promise.allSettled(
    (backoff || signal.aborted ? [] : paths).map(read)
  );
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
  for (const page of extra) {
    accept(page);
  }
  return {
    ...(cursor ? { cursor } : {}),
    backoff,
    items: [...posts.values()].slice(0, 24),
    failed: [trends, tags, ...extra].filter((x) => x.status === "rejected")
      .length,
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
    since?: string
  ) => ReturnType<typeof mastodonCandidates>,
  instance: MastodonInstance = "mastodon.social"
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
      const signal = AbortSignal.any([shutdown, AbortSignal.timeout(8000)]);
      if (await redis.get(`${inventory}:pause`)) {
        return;
      }
      const generation = (await redis.get(`${inventory}:generation`)) ?? "0";
      const since =
        instance === "fosstodon.org"
          ? mastodonLocalId.safeParse(await redis.get(cursorKey)).data
          : undefined;
      const { items, failed, backoff, cursor } = await read(signal, since);
      // Cancellation vetoes publication, but the current owner still owes the server its pause.
      const checked = signal.aborted
        ? []
        : await Promise.all(
            items.map(async (item) =>
              (await redis.get(
                `${inventory}:withdrawn:${item.id.split("/").at(-1)}`
              ))
                ? null
                : item
            )
          );
      const eligible = checked.filter((item) => item !== null);
      const cancelled = signal.aborted;
      const count = await redis.eval(
        `
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
if tonumber(ARGV[3])>0 then redis.call('PEXPIRE',KEYS[1],math.max(60000,tonumber(ARGV[3]))) end
if tonumber(ARGV[3])>redis.call('PTTL',KEYS[5]) and tonumber(ARGV[3])>0 then redis.call('SET',KEYS[5],'1','PX',ARGV[3]) end
if ARGV[4]=='cancelled' or (redis.call('GET',KEYS[4]) or '0')~=ARGV[6] then return -1 end
for i=6,#KEYS do if redis.call('EXISTS',KEYS[i])==1 then return -1 end end
if ARGV[5]~='' then redis.call('SET',KEYS[3],ARGV[5],'EX',3600) end
redis.call('SET',KEYS[2],ARGV[2],'EX',90)
return 1`,
        5 + eligible.length,
        leaseKey,
        inventory,
        cursorKey,
        `${inventory}:generation`,
        `${inventory}:pause`,
        ...eligible.map(
          (item) => `${inventory}:withdrawn:${item.id.split("/").at(-1)}`
        ),
        owner,
        cancelled ? "" : JSON.stringify(eligible),
        backoff,
        cancelled ? "cancelled" : "publish",
        cursor ?? "",
        generation
      );
      if (count === 1) {
        report(eligible.length, failed);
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
