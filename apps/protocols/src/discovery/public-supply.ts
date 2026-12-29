import type { ExternalPost } from "@asm/protocols/contracts";
import {
  ProtocolError,
  createExternalTopicMatcher,
} from "@asm/protocols/contracts";
import { isExternalTrendingPost } from "@asm/protocols/discovery";
import type Redis from "ioredis";

import { matchesInventoryWatch } from "./discovery-inventory";
import type { InventoryStore } from "./discovery-inventory-store";
import { isPublicSubject } from "./public-sampling";
import { fetchSupply } from "./recent-supply";

const interval = 30_000;
const hour = 3_600_000;

// The only remote search inputs are independent public observations.
// Give the tail a separate clock so a common divisor never strands a term.
export function publicSubjectTurn(
  editorial: readonly string[],
  stream: readonly string[],
  now: number
) {
  const edition = [...new Set(editorial.filter(isPublicSubject))];
  const subjects = [
    ...new Set([...edition, ...stream.filter(isPublicSubject)]),
  ];
  if (!subjects.length) {
    return;
  }
  const depth = Math.ceil(Math.sqrt(edition.length || subjects.length));
  const slot = Math.floor(now / interval);
  const longTail = subjects.length > depth && slot % 5 === 4;
  const turn = longTail
    ? Math.floor(slot / 5)
    : slot - (subjects.length > depth ? Math.floor(slot / 5) : 0);
  const index = longTail
    ? depth + (turn % (subjects.length - depth))
    : turn % depth;
  const topic = subjects[index];
  if (!topic) {
    return;
  }
  return { topic, rank: index + 1, longTail, slot };
}

// Let the actual distribution of current originals and endorsed videos
// decide which representation is scarce. Skip a healthy subject entirely.
export function publicShortfall(
  topic: string,
  posts: readonly ExternalPost[],
  now: number
) {
  const reference = {
    mode: "latest" as const,
    content: "all" as const,
    topics: [topic],
    explicit: false,
    locale: "all",
  };
  const fresh = new Set<string>();
  const clips = new Set<string>();
  const endorsed = new Set<string>();
  for (const post of posts) {
    const age = now - Date.parse(post.createdAt);
    if (
      post.source !== "bluesky" ||
      post.replyTo ||
      age > 6 * hour ||
      age < 0 ||
      !createExternalTopicMatcher(post)(topic) ||
      !matchesInventoryWatch(post, reference, now)
    ) {
      continue;
    }
    if (age <= hour) {
      fresh.add(post.author.id);
    }
    if (post.media.some((media) => media.type === "video")) {
      clips.add(post.author.id);
    }
    if (isExternalTrendingPost(post)) {
      endorsed.add(post.author.id);
    }
  }
  const video = clips.size < 6 && (fresh.size >= 6 || endorsed.size >= 6);
  if (!video && fresh.size >= 12 && endorsed.size >= 6) {
    return;
  }
  const hours = video ? 24 : 6;
  return {
    watch: {
      ...reference,
      content: video ? ("video" as const) : ("all" as const),
    },
    plan: {
      topic,
      language: undefined,
      kind: video ? "clips" : "rising",
      hours,
      since: new Date(
        Math.floor(now / 60_000) * 60_000 - hours * hour
      ).toISOString(),
    },
  };
}

export function createPublicSampler(options: {
  client: Parameters<typeof fetchSupply>[0]["client"];
  inventory: Pick<InventoryStore, "read" | "put">;
  redis: Pick<Redis, "set" | "get">;
  scope?: string;
  publish: (ids: string[]) => Promise<unknown>;
  busy: () => Promise<boolean>;
}) {
  const scope = options.scope ?? "asm:protocols:public-supply:v1";
  let last = -1;
  let running = false;
  const cooldown = `${scope}:cooldown`;
  return async (
    editorial: readonly string[],
    stream: () => string[],
    now: number
  ) => {
    const slot = Math.floor(now / interval);
    if (last >= slot || running) {
      return;
    }
    const turn = publicSubjectTurn(editorial, stream(), now);
    last = slot;
    if (!turn) {
      return;
    }
    running = true;
    try {
      if ((await options.busy()) || (await options.redis.get(cooldown))) {
        return;
      }
      if (
        (await options.redis.set(`${scope}:${slot}`, "1", "EX", 90, "NX")) !==
        "OK"
      ) {
        return;
      }
      const posts = await options.inventory.read();
      const deficit = publicShortfall(turn.topic, posts, now);
      const summary = { rank: turn.rank, longTail: turn.longTail };
      if (!deficit) {
        return { ...summary, kind: "satisfied" };
      }
      const result = await fetchSupply(
        { ...options, now },
        deficit.plan,
        deficit.watch,
        { known: new Set(posts.map((post) => post.id)), authors: 12 }
      );
      if (result.policyIncomplete) {
        await options.redis.set(cooldown, "1", "EX", 60);
      }
      return { ...summary, ...result };
    } catch (error) {
      if (error instanceof ProtocolError) {
        const delay = Math.max(60, Math.ceil(error.retryAfterSeconds ?? 0));
        await options.redis.set(cooldown, "1", "EX", delay).catch(() => null);
      }
      throw error;
    } finally {
      running = false;
    }
  };
}
