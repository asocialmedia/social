import "server-only";
import { externalUriSchema } from "@asm/protocols/discovery";
import { cacheLife } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import { ProtocolGatewayError } from "@/lib/protocols/gateway";
import { readBlueskyPosts } from "@/lib/protocols/service";

let activePreviews = 0;
let nextPreviewAttempt = 0;
let consecutiveFailures = 0;

async function readPublicBlueskyPost(uri: string) {
  "use cache";
  // Shared HTML uses the guest policy, even for signed-in visitors.
  // Keep crawlers from occupying the whole reader pool during a burst.
  if (activePreviews >= 4 || performance.now() < nextPreviewAttempt) {
    cacheLife({ expire: 6, revalidate: 5, stale: 0 });
    return { post: null, unavailable: null };
  }
  activePreviews += 1;
  let posts: Awaited<ReturnType<typeof readBlueskyPosts>>;
  try {
    posts = await readBlueskyPosts(
      [uri],
      undefined,
      "public-post-seo",
      false,
      true,
      false
    );
  } catch (error) {
    unstable_rethrow(error);
    if (
      error instanceof ProtocolGatewayError &&
      error.code === "media_assessment_pending"
    ) {
      // Keep unassessed media withheld while the worker finishes its verdict.
      cacheLife({ expire: 16, revalidate: 15, stale: 0 });
      return { post: null, unavailable: null };
    }
    // Expected outages must not cross the cache boundary as RSC render errors.
    // Respect bounded provider backoff before trying the public preview again.
    const retryAfter =
      error instanceof ProtocolGatewayError
        ? Math.min(60, Math.max(0, error.retryAfter))
        : 0;
    // Distinct crawler URLs bypass per-post caches. Briefly yield shared reader capacity.
    if (
      error instanceof ProtocolGatewayError &&
      error.code === "upstream_unavailable"
    ) {
      consecutiveFailures += 1;
      if (consecutiveFailures >= 3) {
        nextPreviewAttempt =
          performance.now() + Math.min(5, Math.max(1, retryAfter)) * 1000;
      }
    }
    cacheLife(
      retryAfter > 2
        ? { expire: retryAfter + 1, revalidate: retryAfter, stale: 0 }
        : { expire: 2, revalidate: 0, stale: 0 }
    );
    return {
      post: null,
      unavailable:
        error instanceof Error ? error.message : "source unavailable",
    };
  } finally {
    activePreviews -= 1;
  }
  consecutiveFailures = 0;
  cacheLife({ expire: 300, revalidate: 60, stale: 60 });
  const post = posts.find((candidate) => candidate.id === uri);
  if (!post) {
    return { post: null, unavailable: null };
  }
  return {
    post: {
      ...post,
      asm: undefined,
      discoveryContext: undefined,
      networkRecommendationToken: undefined,
      recommendationSources: undefined,
    },
    unavailable: null,
  };
}

export const getPublicBlueskyPost = cache(
  async (rawUri: string | undefined) => {
    const parsed = externalUriSchema.safeParse(rawUri);
    if (!parsed.success) {
      return null;
    }
    // This preview is keyed by a request query parameter and shares the result across runtime readers.
    await connection();

    try {
      const result = await readPublicBlueskyPost(parsed.data);
      if (result.unavailable !== null) {
        console.warn("Public Bluesky preview unavailable", result.unavailable);
      }
      return result.post;
    } catch (error) {
      unstable_rethrow(error);
      // Unexpected cache failures still leave the interactive reader available.
      console.warn(
        "Public Bluesky preview unavailable",
        error instanceof Error ? error.message : "source unavailable"
      );
      return null;
    }
  }
);
