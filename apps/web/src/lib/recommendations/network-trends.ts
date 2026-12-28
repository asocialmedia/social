import { setImmediate as yieldTurn } from "node:timers/promises";

import {
  filterExternalMediaSafety,
  hiddenExternalTargets,
  networkLanguageMatches,
  promotionPolicy,
  prisma,
  redis,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalPostTopics } from "@asm/protocols/contracts";
import {
  abortable,
  blueskyMediaIsExplicit,
  externalNetworkPostAllowed,
  externalTrendingEngagement,
  filterExternalRecommendations,
  isFeedPromotion,
  networkInterestScore,
} from "@asm/protocols/discovery";
import { after } from "next/server";

import type {
  CoverageTopic,
  NetworkTopic,
} from "@/components/home/sidebars/right/trending-actions";
import { safeTrendLabel } from "@/components/home/sidebars/right/trending-utils";
import { getWebLogger } from "@/lib/otel";
import { readExternalFeedback } from "@/lib/protocols/feedback";
import { readMastodonCandidates } from "@/lib/protocols/mastodon-candidates";
import { localDiscoveryTopics } from "@/lib/protocols/recommendations";
import { recentCoverage } from "@/lib/world/coverage";
import { currentWorldStories, worldFeed } from "@/lib/world/feed";
import { worldPromotionPost } from "@/lib/world/promotion";
import { scoreArticles } from "@/lib/world/ranking";

import type { NetworkFeedContext } from "./network-context";

const hour = 3_600_000;

// Within a source, evidence from one author counts once. Prefer actual tags
// over inferred labels and retain the strongest safe example for navigation.
export function mastodonTopics(
  posts: ExternalPost[],
  context: NetworkFeedContext,
  interests: readonly string[],
  now = Date.now()
): CoverageTopic[] {
  const groups = new Map<
    string,
    Map<string, { post: ExternalPost; score: number }>
  >();
  const related = new Set(localDiscoveryTopics(context, [], interests));
  for (const post of posts) {
    const age = (now - Date.parse(post.createdAt)) / hour;
    if (
      post.source !== "mastodon" ||
      !networkLanguageMatches(
        post.text,
        post.languages,
        context.preferences.contentLanguages ?? [context.preferences.language]
      ) ||
      !(age >= -1 / 60 && age <= 48) ||
      blueskyMediaIsExplicit(post) ||
      isFeedPromotion(post) ||
      !externalNetworkPostAllowed(post, context.preferences, context.topicScope)
    ) {
      continue;
    }
    const tags = externalPostTopics(post);
    const text = post.text.replaceAll(/https?:\/\/\S+|@\S+/giu, " ");
    const roots = interests.filter(
      (interest) =>
        networkInterestScore(text, tags, [interest], context.topicScope) > 0
    );
    if (
      interests.length &&
      !roots.length &&
      !tags.some((topic) => related.has(topic))
    ) {
      continue;
    }
    const engagement = externalTrendingEngagement(post);
    const score = (1 + Math.log1p(engagement)) / (1 + age / 6);
    for (const topic of new Set([
      ...tags,
      ...roots.filter((root) => networkInterestScore(text, tags, [root]) > 0),
    ])) {
      const key = topic.toLowerCase();
      // Matching prose or a sibling tag cannot qualify this label.
      if (
        key.length < 3 ||
        !safeTrendLabel(key) ||
        (interests.length &&
          !related.has(key) &&
          networkInterestScore("", [key], interests, context.topicScope) === 0)
      ) {
        continue;
      }
      const authors =
        groups.get(key) ??
        new Map<string, { post: ExternalPost; score: number }>();
      if ((authors.get(post.author.id)?.score ?? 0) < score) {
        authors.set(post.author.id, { post, score });
      }
      groups.set(key, authors);
    }
  }
  const seen = new Set<string>();
  return [...groups]
    .flatMap(([topic, authors]) => {
      const rows = [...authors.values()].toSorted((a, b) => b.score - a.score);
      const best = rows[0].post;
      if (rows.length < 2 && externalTrendingEngagement(best) < 10) {
        return [];
      }
      return [
        {
          topic,
          rows,
          best,
          score: rows.reduce((total, row) => total + row.score, 0),
        },
      ];
    })
    .toSorted((a, b) => b.score - a.score)
    .filter(({ best }) => {
      if (seen.has(best.id)) {
        return false;
      }
      seen.add(best.id);
      return true;
    })
    .slice(0, 12)
    .map(({ topic, rows, best }) => ({
      type: "coverage_topic",
      source: "mastodon",
      topic,
      displayName: `#${topic}`,
      link: best.url,
      description: `Mastodon · ${rows.length} ${rows.length === 1 ? "author" : "authors"}`,
    }));
}

async function readMastodon(
  context: NetworkFeedContext,
  interests: readonly string[],
  viewer: string | undefined,
  signal: AbortSignal
) {
  if (process.env.ASM_MASTODON_READS === "0") {
    return [];
  }
  const [rows, excluded] = await Promise.all([
    readMastodonCandidates(redis, signal),
    viewer ? readExternalFeedback(viewer, true) : new Set<string>(),
  ]);
  const posts = filterExternalRecommendations(rows, excluded);
  const [hidden, policy, visible] = await Promise.all([
    hiddenExternalTargets(posts.flatMap((post) => [post.id, post.author.id])),
    promotionPolicy(posts, viewer),
    filterExternalMediaSafety(posts, { enqueue: false, feed: true }),
  ]);
  return mastodonTopics(
    visible.filter(
      (post) =>
        !hidden.has(post.id) &&
        !hidden.has(post.author.id) &&
        !policy.suppressed.has(post.id) &&
        !policy.demoted.has(post.id)
    ),
    context,
    interests
  );
}

async function readRss(
  context: NetworkFeedContext,
  viewer: string | undefined,
  signal: AbortSignal
): Promise<CoverageTopic[]> {
  const current = currentWorldStories();
  const { stories } = current.length
    ? { stories: current }
    : await worldFeed(after);
  const now = Date.now();
  const recent = stories.filter(
    (story) =>
      story.published >= now - 48 * hour && story.url.startsWith("https://")
  );
  const votes = viewer
    ? await prisma.orm.public.WorldVote.where({ userId: viewer, value: -1 })
        .select("storyKey", "value")
        .all()
    : [];
  // Busy wires can contribute thousands of articles. Score in short batches
  // so the event loop can complete concurrent inventory reads within 200 ms.
  const voteValues = new Map(votes.map((row) => [row.storyKey, row.value]));
  const byPublisher = new Map<string, number>();
  const samples: ReturnType<typeof scoreArticles> = [];
  const ordered = recent.toSorted((a, b) => b.published - a.published);
  for (let start = 0; start < ordered.length; start += 96) {
    signal.throwIfAborted();
    const batch = ordered
      .slice(start, start + 96)
      .filter((story) => (byPublisher.get(story.source) ?? 0) < 12);
    if (!batch.length) {
      continue;
    }
    if (start) {
      // oxlint-disable-next-line no-await-in-loop -- yield between CPU-bound batches.
      await yieldTurn(undefined, { signal });
    }
    const scored = scoreArticles(
      batch,
      context,
      {},
      voteValues,
      now,
      true,
      new Set(),
      "Latest"
    );
    for (const entry of scored) {
      const { source } = entry.post.item;
      const count = byPublisher.get(source) ?? 0;
      if (count < 12) {
        byPublisher.set(source, count + 1);
        samples.push(entry);
      }
    }
  }
  const candidates = samples.map(({ post }) => post.item);
  const policy = await promotionPolicy(
    candidates.map(worldPromotionPost),
    viewer
  );
  const visible = candidates.filter(
    (item) =>
      !policy.suppressed.has(`world:${item.key}`) &&
      !policy.demoted.has(`world:${item.key}`)
  );
  const seen = new Set<string>();
  const topics: CoverageTopic[] = [];
  for (const { topic, rows, publishers } of recentCoverage(visible, now)) {
    const lead = rows.find((row) => !seen.has(row.key));
    if (!lead) {
      continue;
    }
    seen.add(lead.key);
    topics.push({
      topic,
      source: "rss",
      type: "coverage_topic",
      displayName: topic,
      link: lead.url,
      description: `RSS · ${rows.length} stories · ${publishers} ${publishers === 1 ? "publisher" : "publishers"}`,
    });
    if (topics.length === 12) {
      break;
    }
  }
  return topics;
}

export async function networkCoverage(
  context: NetworkFeedContext,
  interests: readonly string[],
  viewer: string | undefined,
  request: AbortSignal
) {
  const start = Date.now();
  const signal = AbortSignal.any([request, AbortSignal.timeout(900)]);
  const results = await Promise.allSettled([
    abortable(readMastodon(context, interests, viewer, signal), signal),
    abortable(readRss(context, viewer, signal), signal),
  ]);
  const [mastodon, rss] = results.map((result) =>
    result.status === "fulfilled" ? result.value : []
  );
  const unavailable = (["mastodon", "rss"] as const).filter(
    (_, index) => results[index].status === "rejected"
  );
  getWebLogger()?.info(
    {
      event: "feed.topics.coverage",
      mastodon: mastodon.length,
      rss: rss.length,
      unavailable,
      durationMs: Date.now() - start,
    },
    "Network topic evidence"
  );
  return { mastodon, rss, unavailable };
}

const label = (row: NetworkTopic) =>
  row.topic.normalize("NFKC").trim().toLowerCase().replace(/^#+/u, "");

// Give each stream one lead. Move an earlier choice to its next available
// label when that is the only way to represent a smaller stream.
export function mixNetworkTopics(...streams: NetworkTopic[][]) {
  const owners = new Map<string, number>();
  const leads = new Map<number, NetworkTopic>();
  const assign = (index: number, tried: Set<string>): boolean => {
    const options = (streams[index] ?? []).filter(
      (row) => label(row) && !tried.has(label(row))
    );
    const free = options.find((row) => !owners.has(label(row)));
    if (free) {
      owners.set(label(free), index);
      leads.set(index, free);
      return true;
    }
    for (const row of options) {
      const key = label(row);
      const owner = owners.get(key);
      if (owner === undefined || tried.has(key)) {
        continue;
      }
      tried.add(key);
      if (assign(owner, tried)) {
        owners.set(key, index);
        leads.set(index, row);
        return true;
      }
    }
    return false;
  };
  for (const [index, stream] of streams.entries()) {
    if (!assign(index, new Set())) {
      // A single shared subject can still offer different reporting and links.
      const first = stream.find((row) => label(row));
      if (first) {
        leads.set(index, first);
      }
    }
  }
  const result = streams
    .flatMap((_, index) => leads.get(index) ?? [])
    .slice(0, 30);
  const seen = new Set(result.map(label));
  const queues = streams.map((stream) => stream.values());
  while (result.length < 30) {
    const before = result.length;
    for (const queue of queues) {
      for (const row of queue) {
        const key = label(row);
        if (!key || seen.has(key)) {
          continue;
        }
        seen.add(key);
        result.push(row);
        break;
      }
      if (result.length === 30) {
        break;
      }
    }
    if (before === result.length) {
      break;
    }
  }
  return result;
}
