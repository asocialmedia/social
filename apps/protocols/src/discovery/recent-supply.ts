import { createHash } from "node:crypto";

import type { BlueskyClient } from "@asm/protocols/bluesky";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  isExternalTrendingPost,
  isExplicitTagOrTopic,
  blueskyMediaIsExplicit,
} from "@asm/protocols/discovery";
import type { z } from "zod";

import { verifyDiscoveryAuthors } from "./discovery-ingestion";
import { matchesInventoryWatch } from "./discovery-inventory";
import type { InventoryStore } from "./discovery-inventory-store";
import type { discoveryWatchSchema } from "./discovery-live";

type Watch = z.infer<typeof discoveryWatchSchema>;
const hour = 3_600_000;

// A large historical pool can have almost no active creators. Select a shorter
// search window as the head fills. An ordinary refresh still owns pagination.
export function recentSupplyPlan(
  watch: Watch,
  head: ExternalPost[],
  now: number
) {
  const { mode, content, locale } = watch;
  // A permissive reader can use strict inventory. A permissive result must
  // never be written back to it, even on a cache hit.
  const topics = watch.topics.filter((topic) => !isExplicitTagOrTopic(topic));
  const clips = content === "video";
  if (!topics.length || (!clips && mode === "latest")) {
    return;
  }
  const minute = Math.floor(now / 60_000);
  const topic = topics[minute % topics.length];
  if (!topic) {
    return;
  }
  const recent = new Set<string>();
  const active = new Set<string>();
  for (const post of head) {
    if (blueskyMediaIsExplicit(post)) {
      continue;
    }
    const age = now - Date.parse(post.createdAt);
    if (age < hour) {
      active.add(post.author.id);
    }
    if (age < 6 * hour) {
      recent.add(post.author.id);
    }
  }
  if (active.size >= 10) {
    return;
  }
  let hours = recent.size >= 6 ? 1 : 6;
  if (clips) {
    // Recent video search returns the newest eligible clips even on a thin topic.
    hours = recent.size >= 6 ? 6 : 72;
  }
  const language = locale === "all" ? undefined : locale;
  const kind = clips ? "clips" : "rising";
  const key = createHash("sha256")
    .update(JSON.stringify([topic, language, kind]))
    .digest("hex");
  return {
    topic,
    kind,
    hours,
    language,
    lease: `asm:protocols:recent:v1:${key}`,
    since: new Date((minute - hours * 60) * 60_000).toISOString(),
  };
}

// Use one scheduled read in place of a head refresh. Share the budget across
// modes and replicas. Keep the rest of the page for other views and rechecks.
export async function refreshRecentSupply(options: {
  client: Pick<BlueskyClient, "searchPosts" | "allowsRecommendations">;
  acquire: (key: string) => Promise<boolean>;
  inventory: Pick<InventoryStore, "put">;
  watch: Watch;
  head: ExternalPost[];
  now: number;
}) {
  const { watch, head, now } = options;
  const plan = recentSupplyPlan(watch, head, now);
  if (!plan || !(await options.acquire(plan.lease))) {
    return;
  }
  const clips = plan.kind === "clips";
  const page = await options.client.searchPosts(
    plan.topic,
    clips ? "latest" : "top",
    {
      hasVideo: clips,
      language: plan.language,
      limit: 50,
      since: plan.since,
    }
  );
  const seen = new Set<string>();
  const authors = new Map<string, number>();
  const accepted: ExternalPost[] = [];
  const expected = {
    ...watch,
    explicit: false,
    mode: "latest" as const,
    topics: [plan.topic],
  };
  for (const post of page.items.slice(0, 50)) {
    const count = authors.get(post.author.id) ?? 0;
    const published = Date.parse(post.createdAt);
    if (
      post.source !== "bluesky" ||
      post.replyTo ||
      seen.has(post.id) ||
      count >= 2 ||
      !(published >= Date.parse(plan.since) && published <= now + 5000) ||
      !matchesInventoryWatch(post, expected, now)
    ) {
      continue;
    }
    seen.add(post.id);
    authors.set(post.author.id, count + 1);
    accepted.push(post);
  }
  const { permitted, failure } = await verifyDiscoveryAuthors(
    options.client,
    accepted
  );
  if (permitted.length) {
    await options.inventory.put(permitted, now);
  }
  return {
    kind: plan.kind,
    hours: plan.hours,
    received: page.items.length,
    eligible: permitted.length,
    policyWithheld: accepted.length - permitted.length,
    policyIncomplete: Boolean(failure),
    authors: new Set(permitted.map((post) => post.author.id)).size,
    underHour: permitted.filter(
      (post) => now - Date.parse(post.createdAt) < hour
    ).length,
    trending: permitted.filter((post) => isExternalTrendingPost(post)).length,
  };
}
