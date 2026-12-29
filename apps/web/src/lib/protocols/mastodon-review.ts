import {
  filterExternalMediaSafety,
  hiddenExternalTargets,
  redis,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  isFeedPromotion,
  blueskyMediaIsExplicit,
} from "@asm/protocols/discovery";

import { getWebLogger } from "@/lib/otel";
import { readFeedAuthority } from "@/lib/recommendations/feed-authority";

import { readMastodonCandidates } from "./mastodon-candidates";

const endorsements = (post: ExternalPost) =>
  (post.upstreamCounts.likes ?? 0) + (post.upstreamCounts.reposts ?? 0);

export function reviewCandidates(posts: ExternalPost[], now = Date.now()) {
  const ordered = posts
    .filter(
      (post) =>
        post.source === "mastodon" &&
        post.countersObservedAt !== undefined &&
        post.countersObservedAt <= now + 5000 &&
        now - post.countersObservedAt < 35_000 &&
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
  const authority = await readFeedAuthority();
  if (
    !authority.acceptSafetyJobs ||
    !(await redis.set("asm:mastodon:review:v1", "1", "EX", 28, "NX"))
  ) {
    return;
  }
  const rows = reviewCandidates(
    await readMastodonCandidates(redis, AbortSignal.timeout(500))
  );
  if (!rows.length) {
    return;
  }
  const hidden = await hiddenExternalTargets(
    rows.flatMap((post) => [post.id, post.author.id])
  );
  const visible = rows.filter(
    (post) => !hidden.has(post.id) && !hidden.has(post.author.id)
  );
  const ready = await filterExternalMediaSafety(visible, {
    enqueueLimit: 14,
    feed: true,
  });
  getWebLogger()?.info(
    {
      event: "feed.mastodon.review",
      candidates: visible.length,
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
