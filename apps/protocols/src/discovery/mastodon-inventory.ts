import type { ExternalPost } from "@asm/protocols/contracts";
import {
  mastodonInventoryKey,
  readJsonBounded,
  retryAfterMs,
} from "@asm/protocols/discovery";
import type Redis from "ioredis";
import { z } from "zod";

import { normalizeMastodonStatus } from "./mastodon-status";

const tag = z.object({ name: z.string().regex(/^[\p{L}\p{N}_]{1,64}$/u) });
const leaseKey = `${mastodonInventoryKey}:lease`;

// No profile terms, cookies or viewer identifiers leave the coordinator.
// Follow a rotating pair of public trending tags for recent, lower-volume posts.
export async function mastodonCandidates(
  signal: AbortSignal,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch
) {
  let backoff = 0;
  const read = async (path: string) => {
    const response = await request(`https://mastodon.social/api/v1/${path}`, {
      headers: {
        accept: "application/json",
        "user-agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
      },
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      if (response.status === 429) {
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
      const post = normalizeMastodonStatus(value, observedAt);
      if (!post || authors.has(post.author.id)) {
        continue;
      }
      posts.set(post.id, post);
      authors.add(post.author.id);
    }
  };
  const [trends, tags] = await Promise.allSettled([
    read("trends/statuses?limit=40"),
    read("trends/tags?limit=10"),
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
  const paths = selected.map(
    (name) => `timelines/tag/${encodeURIComponent(name)}?local=true&limit=20`
  );
  // Most globally trending rows come from other instances. Only scan further
  // when local public authors are scarce and upstream returned a full page.
  if (
    trends.status === "fulfilled" &&
    trends.value.length === 40 &&
    posts.size < 8
  ) {
    paths.push(
      "trends/statuses?limit=40&offset=40",
      "trends/statuses?limit=40&offset=80"
    );
  }
  const extra = await Promise.allSettled((backoff ? [] : paths).map(read));
  for (const page of extra) {
    accept(page);
  }
  return {
    backoff,
    items: [...posts.values()].slice(0, 24),
    failed: [trends, tags, ...extra].filter((x) => x.status === "rejected")
      .length,
  };
}

// An expiring owner doubles as the minimum interval across replicas. Replace
// the entire small snapshot so removals and changed visibility age out.
export function createMastodonRefresh(
  redis: Pick<Redis, "set" | "eval">,
  shutdown: AbortSignal,
  report: (accepted: number, failed: number) => void,
  read = mastodonCandidates
) {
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
      const { items, failed, backoff } = await read(signal);
      // Cancellation vetoes publication, but the current owner still owes the server its pause.
      const cancelled = signal.aborted;
      const count = await redis.eval(
        `
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
if tonumber(ARGV[3])>0 then redis.call('PEXPIRE',KEYS[1],math.max(60000,tonumber(ARGV[3]))) end
if ARGV[4]=='cancelled' then return -1 end
redis.call('SET',KEYS[2],ARGV[2],'EX',90)
return 1`,
        2,
        leaseKey,
        mastodonInventoryKey,
        owner,
        cancelled ? "" : JSON.stringify(items),
        backoff,
        cancelled ? "cancelled" : "publish"
      );
      if (count === 1) {
        report(items.length, failed);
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
