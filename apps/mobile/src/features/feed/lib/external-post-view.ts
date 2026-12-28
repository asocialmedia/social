import {
  externalAiDeclaration,
  externalPostTopics,
} from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";

import type { FeedPost } from "./feed-types";
import { isSafeYoutubeId, linkFallbackLabel } from "./link-embeds";

const TRACKING_PARAM_RE =
  /^(?:utm_[a-z_]+|fbclid|gclid|dclid|msclkid|igsh|igshid|si|ref_src|ref_url|cmpid|spm|scid|twclid|yclid|_hsenc|_hsmi|mc_cid|mc_eid)$/i;
const KEPT_PARAMS = new Set(["v", "t", "start", "list", "index", "abtestid"]);

function sanitizeExternalEmbedUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  parsed.username = "";
  parsed.password = "";
  if (parsed.href.length > 2048) {
    return null;
  }
  const kept = new URLSearchParams();
  for (const [key, value] of parsed.searchParams) {
    if (KEPT_PARAMS.has(key.toLowerCase()) || !TRACKING_PARAM_RE.test(key)) {
      kept.append(key, value);
    }
  }
  const query = kept.toString();
  const base = `https://${parsed.host}${parsed.pathname}`;
  return query ? `${base}?${query}` : base;
}

function youtubeVideoIdFromUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  const isYouTube =
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "youtu.be";
  if (!isYouTube) {
    return null;
  }
  if (host === "youtu.be") {
    const id = parsed.pathname.slice(1).split("/")[0] ?? "";
    return isSafeYoutubeId(id) ? id : null;
  }
  const vParam = parsed.searchParams.get("v");
  if (isSafeYoutubeId(vParam)) {
    return vParam;
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  const kinds = new Set(["shorts", "embed", "live", "v"]);
  if (segments.length >= 2 && kinds.has(segments[0]?.toLowerCase() ?? "")) {
    const id = segments[1] ?? "";
    return isSafeYoutubeId(id) ? id : null;
  }
  return null;
}

function siteNameFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./u, "");
  } catch {
    return null;
  }
}

const EXPLICIT_LABELS = new Set([
  "adult",
  "corpse",
  "gore",
  "graphic-media",
  "nsfw",
  "nudity",
  "porn",
  "pornography",
  "r18",
  "r-18",
  "self-harm",
  "sexual",
  "torture",
  "violence",
  "xxx",
]);

const EXPLICIT_TAGS = new Set([
  "18+",
  "adult",
  "ecchi",
  "erotic",
  "gore",
  "hentai",
  "lewd",
  "nsfw",
  "nsfwart",
  "porn",
  "pornography",
  "r18",
  "r-18",
  "sex",
  "sexual",
  "xxx",
]);

const EXPLICIT_HASHTAG_REGEX =
  /#(?:18\+|adult|ecchi|erotic|gore|hentai|lewd|nsfw|porn|r18|r-18|xxx)\b/i;

export function externalCommentCount(
  post: ExternalPost,
  local = post.asm?.comments ?? 0
) {
  return local + (post.upstreamCounts?.replies ?? 0);
}

export function externalPostView(post: ExternalPost): FeedPost {
  // Web's presentation.ts: a Bluesky AI label marks every attachment, with
  // its source so the badge never implies verified provenance.
  const aiDeclaration = externalAiDeclaration(post);
  return {
    _count: {
      bookmarks: 0,
      comments: externalCommentCount(post),
      responses: post.asm?.responses ?? 0,
      vote: post.upstreamCounts?.likes ?? 0,
    },
    attachments: post.media.map((media) => ({
      ...(aiDeclaration
        ? { aiGenerated: true, aiGeneratedSource: "bluesky-label" as const }
        : {}),
      altText: media.alt,
      hasHls: media.type === "video" && post.source === "bluesky",
      height: media.height,
      id: media.url,
      thumbnailKey: media.thumbnailUrl,
      type: media.type === "video" ? "VIDEO" : "IMAGE",
      width: media.width,
    })),
    content: post.text,
    createdAt: post.createdAt,
    discoveryContext: post.discoveryContext,
    embeds: post.externalLink
      ? (() => {
          const rawUrl = post.externalLink.url;
          const sanitized = sanitizeExternalEmbedUrl(rawUrl) ?? rawUrl;
          const videoId = youtubeVideoIdFromUrl(rawUrl);
          return JSON.stringify([
            {
              description: post.externalLink.description,
              imageUrl: post.externalLink.thumbnailUrl,
              siteName: siteNameFromUrl(rawUrl),
              title:
                post.externalLink.title.trim() || linkFallbackLabel(rawUrl),
              type: videoId ? "youtube" : "link",
              url: sanitized,
              videoId,
            },
          ]);
        })()
      : null,
    explicitContent:
      [post.labels, post.selfLabels, post.author.labels].some((labels) =>
        labels?.some((label) => EXPLICIT_LABELS.has(label.toLowerCase()))
      ) ||
      [...(post.tags ?? []), ...(post.facets?.tags ?? [])].some((tag) =>
        EXPLICIT_TAGS.has(tag.toLowerCase().replace(/^#+/u, ""))
      ) ||
      Boolean(post.text && EXPLICIT_HASHTAG_REGEX.test(post.text)),
    external: post,
    externalParent: post.quotedUri ? { uri: post.quotedUri } : null,
    id: post.id,
    networkRecommendationToken: post.networkRecommendationToken,
    recommendationSources: post.recommendationSources,
    semanticTags: externalPostTopics(post),
    user: {
      avatarUrl: post.author.avatarUrl ?? null,
      displayName: post.author.displayName,
      id: post.author.id,
      username: post.author.handle,
    },
    userId: post.author.id,
  };
}

// Hot-path memo for per-tick callers (viewability publishing, impression
// mapping) and cards: the view allocates a fresh FeedPost plus per-media
// objects and runs label regexes, so calling it per visible row per scroll
// tick is pure garbage. External posts are treated as immutable everywhere
// (BlueskyPostCard memos on post identity), so caching by object identity is
// sound; WeakMap entries die with their pages.
const externalPostViewCache = new WeakMap<ExternalPost, FeedPost>();
export function getExternalPostView(post: ExternalPost): FeedPost {
  const cached = externalPostViewCache.get(post);
  if (cached) {
    return cached;
  }
  const view = externalPostView(post);
  externalPostViewCache.set(post, view);
  return view;
}
