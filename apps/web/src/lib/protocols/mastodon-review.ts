import {
  externalMediaSafetyInput,
  externalMediaVerdicts,
  filterExternalMediaSafety,
  hiddenExternalTargets,
  redis,
} from "@asm/db";
import {
  publicEvidence,
  publicAssociationKey,
  externalPostTopics,
  measureTopicSupply,
} from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  isFeedPromotion,
  blueskyMediaIsExplicit,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getWebLogger } from "@/lib/otel";
import { readFeedAuthority } from "@/lib/recommendations/feed-authority";

import { readMastodonCandidates } from "./mastodon-candidates";
import { publicAnchors, replaceAssociations } from "./recommendations";
import { updateSemanticIndex } from "./semantic-worker";

function parseLinks(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const endorsements = (post: ExternalPost) =>
  (post.upstreamCounts.likes ?? 0) + (post.upstreamCounts.reposts ?? 0);

export function reviewCandidates(posts: ExternalPost[], now = Date.now()) {
  const ordered = posts
    .filter(
      (post) =>
        post.source === "mastodon" &&
        post.countersObservedAt !== undefined &&
        post.countersObservedAt <= now + 5000 &&
        // Leave 25 seconds of the verified location lifetime for queueing and download.
        now - post.countersObservedAt < 65_000 &&
        post.media.length > 0 &&
        post.media.length <= 4 &&
        (post.media.length === 1 ||
          post.media.every((asset) => asset.type === "image")) &&
        !isFeedPromotion(post) &&
        !blueskyMediaIsExplicit(post)
    )
    .toSorted(
      (a, b) =>
        Number(endorsements(b) > 0) - Number(endorsements(a) > 0) ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
  // The worker admits 36 photos a minute. Reserve at least a third for
  // interactive reads and never submit a partial gallery for assessment.
  const clips = ordered
    .filter((post) => post.media[0]?.type === "video")
    .slice(0, 2);
  const photos: ExternalPost[] = [];
  let budget = 12;
  const subjects = new Set<string>();
  const images = ordered.filter((post) => post.media[0]?.type === "image");
  for (const diverse of [true, false]) {
    for (const post of images) {
      const subject = post.tags?.[0]?.toLowerCase() ?? post.author.id;
      if (
        photos.includes(post) ||
        post.media.length > budget ||
        (diverse && subjects.has(subject))
      ) {
        continue;
      }
      photos.push(post);
      subjects.add(subject);
      budget -= post.media.length;
      if (!budget) {
        return [...clips, ...photos];
      }
    }
  }
  return [...clips, ...photos];
}

// Start review before the first reader sees a new public snapshot. Existing
// queue caps, source fences, verdict checks and viewer policy still apply.
async function prepareMedia() {
  const [authority, rows, raw] = await Promise.all([
    readFeedAuthority(),
    readMastodonCandidates(redis, AbortSignal.timeout(500)),
    redis.get(publicAssociationKey).catch(() => null),
  ]);
  if (raw && raw.length < 1_000_000) {
    const parsed = z
      .array(
        z.object({
          term: z.string().max(48),
          related: z.array(z.string().max(48)).max(6),
        })
      )
      .max(512)
      .safeParse(parseLinks(raw));
    if (parsed.success) {
      replaceAssociations("bluesky", parsed.data);
    }
  }
  if (!rows.length) {
    return;
  }
  const hidden = await hiddenExternalTargets(
    rows.flatMap((post) => [post.id, post.author.id])
  );
  const candidates = rows.filter(
    (post) =>
      !hidden.has(post.id) &&
      !hidden.has(post.author.id) &&
      !isFeedPromotion(post) &&
      !blueskyMediaIsExplicit(post)
  );
  const inputs = candidates.map(externalMediaSafetyInput);
  const verdicts = await externalMediaVerdicts(inputs, { enqueue: false });
  const supply = measureTopicSupply(
    candidates.map((post, i) => ({
      author: post.author.id,
      topics: publicEvidence(externalPostTopics(post), post.text),
      at: Date.parse(post.createdAt),
      ready: !inputs[i].images.length || verdicts.get(inputs[i].key) === "safe",
    })),
    Date.now()
  );
  const links = supply.index.links();
  replaceAssociations("mastodon", links);
  void updateSemanticIndex(
    "mastodon",
    candidates.flatMap((post, i) =>
      !inputs[i].images.length || verdicts.get(inputs[i].key) === "safe"
        ? [
            {
              key: JSON.stringify([post.id, post.revision]),
              text: post.text
                .replaceAll(/https?:\/\/\S+|@\S+/gu, " ")
                .slice(0, 512),
              author: post.author.id,
              tags: publicEvidence(externalPostTopics(post), post.text),
            },
          ]
        : []
    ),
    publicAnchors()
  );
  if (
    !authority.acceptSafetyJobs ||
    !(await redis.set("asm:mastodon:review:v1", "1", "EX", 28, "NX"))
  ) {
    return;
  }
  const pending = candidates.filter(
    (_, i) => inputs[i].images.length && !verdicts.get(inputs[i].key)
  );
  const visible = reviewCandidates(pending);
  const ready = await filterExternalMediaSafety(visible, {
    enqueueLimit: 14,
    feed: true,
  });
  getWebLogger()?.info(
    {
      event: "feed.mastodon.review",
      candidates: visible.length,
      inventory: rows.length,
      unclassified: pending.length,
      topics: supply.topics,
      links: links.length,
      samples: JSON.stringify(supply.samples),
      clips: visible.filter((post) => post.media[0]?.type === "video").length,
      galleries: visible.filter((post) => post.media.length > 1).length,
      ready: ready.length,
    },
    "Public media review"
  );
}

const run = () => {
  void prepareMedia().catch(() =>
    getWebLogger()?.warn(
      { event: "feed.mastodon.review.failed" },
      "Public media review deferred"
    )
  );
};

let timer: ReturnType<typeof setInterval> | undefined;
export function startMastodonReview() {
  if (timer) {
    return;
  }
  timer = setInterval(run, 30_000);
  timer.unref();
  run();
}
