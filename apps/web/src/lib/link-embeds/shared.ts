// Link-embed contracts and pure URL logic. Client-safe: no server imports.
// The server resolver (./server) and the React renderers both build on this,
// so the URL sanitization rules cannot drift between editor preview and the
// published post card.

import { LinkifyIt } from "linkify-it";

// Hard cap on embed cards rendered below a post (mirrors Discord's behavior
// of collapsing link previews past the first few).
export const MAX_POST_EMBEDS = 5;

// A resolved link preview persisted on the post row at publish time.
export interface LinkEmbed {
  // og:description / tweet text, entity-decoded and length-capped.
  description?: string | null;
  // RAW remote image URL. Never rendered directly - always proxied through
  // /api/link-preview/image so viewer IPs never reach the origin site and
  // non-image payloads can never reach the browser.
  imageUrl?: string | null;
  siteName?: string | null;
  // Human title shown instead of the raw URL ("prettified").
  title: string;
  type: "link" | "youtube";
  // Sanitized display/href URL: tracking params stripped, credentials
  // removed, length-capped.
  url: string;
  // YouTube only: 11-char video id, rendered as a youtube-nocookie player.
  videoAuthor?: string | null;
  videoId?: string | null;
  // Shared World story metadata persisted inside Posts.embeds JSON so feeds
  // render the custom outlet-tinted aura card without a DB migration.
  worldAuthor?: string | null;
  worldComments?: number | null;
  worldDiscussion?: string | null;
  worldKey?: string | null;
  worldPoints?: number | null;
  worldPublished?: number | null;
  worldSource?: string | null;
}

const linkify = new LinkifyIt({ fuzzyLink: true });

// Display-side caps shared with the OG parser (kept here so client-side
// stored-embed validation and server-side scraping cannot drift).
export const EMBED_TITLE_MAX_LENGTH = 200;
export const EMBED_DESCRIPTION_MAX_LENGTH = 300;

// Tracking params stripped from every embedded link's display URL. Matching
// is case-insensitive and prefix-based for the utm family.
const TRACKING_PARAM_RE =
  /^(?:utm_[a-z_]+|fbclid|gclid|dclid|msclkid|igsh|igshid|si|ref_src|ref_url|cmpid|spm|scid|twclid|yclid|_hsenc|_hsmi|mc_cid|mc_eid)$/i;

// Query params that carry meaning and must survive sanitization even when a
// platform would call them "tracking" (YouTube's sharing param set).
const KEPT_PARAMS = new Set(["v", "t", "start", "list", "index", "abtestid"]);

export const URL_MAX_LENGTH = 2048;

/**
 * Normalizes a URL for storage/display: strips tracking query params,
 * removes embedded credentials, caps length, and collapses the protocol to
 * https for the href when the scheme was http (display-only upgrade; the
 * server resolver still validates whatever the author wrote). Returns null
 * when the URL is not http(s), over-length, or unparseable.
 */
export function sanitizeEmbedUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  // Credentials in the URL (https://user:pass@host) are never displayed.
  parsed.username = "";
  parsed.password = "";
  if (parsed.href.length > URL_MAX_LENGTH) {
    return null;
  }

  const kept = new URLSearchParams();
  for (const [key, value] of parsed.searchParams) {
    if (KEPT_PARAMS.has(key.toLowerCase()) || !TRACKING_PARAM_RE.test(key)) {
      kept.append(key, value);
    }
  }
  const query = kept.toString();
  // Display href upgrades http to https: every mainstream link target
  // serves TLS, and mixed-origin http iframes/images would be blocked by
  // the browser anyway.
  const base = `https://${parsed.host}${parsed.pathname}`;
  return query ? `${base}?${query}` : base;
}
/**
 * Extracts up to MAX_POST_EMBEDS unique, sanitized http(s) URLs from post
 * content in first-appearance order. Dedupe key is the sanitized URL, so a
 * tracked and untracked form of the same link produce one embed.
 */
export function extractPostUrls(content: string): string[] {
  if (!content) {
    return [];
  }
  const matches = linkify.match(content) ?? [];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const match of matches) {
    if (urls.length >= MAX_POST_EMBEDS) {
      break;
    }
    if (match.url.length > URL_MAX_LENGTH) {
      continue;
    }
    const sanitized = sanitizeEmbedUrl(match.url);
    if (!sanitized || seen.has(sanitized)) {
      continue;
    }
    seen.add(sanitized);
    urls.push(sanitized);
  }
  return urls;
}

// YouTube ids are exactly 11 chars of the base64url alphabet.
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Extracts the video id from every YouTube URL shape: watch?v=, youtu.be/,
 /shorts/, /embed/, /live/. Returns null for non-videos.
 */
export function youtubeVideoIdFromUrl(url: string): string | null {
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
    return YOUTUBE_ID_RE.test(id) ? id : null;
  }

  const vParam = parsed.searchParams.get("v");
  if (vParam && YOUTUBE_ID_RE.test(vParam)) {
    return vParam;
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  const kinds = new Set(["shorts", "embed", "live", "v"]);
  if (segments.length >= 2 && kinds.has(segments[0]?.toLowerCase() ?? "")) {
    const id = segments[1] ?? "";
    return YOUTUBE_ID_RE.test(id) ? id : null;
  }
  return null;
}

export { isPrivateOrReservedHost } from "@asm/protocols/contracts";

/**
 * Validates a stored Post.embeds JSON value into LinkEmbed[] (defense
 * against garbage/stale rows): only well-shaped entries survive, capped at
 * MAX_POST_EMBEDS. The YouTube video id is re-checked against the strict
 * alphabet so the client renderer's iframe src can trust it.
 */
export function parseStoredEmbeds(value: unknown): LinkEmbed[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const embeds: LinkEmbed[] = [];
  for (const raw of value) {
    if (embeds.length >= MAX_POST_EMBEDS) {
      break;
    }
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const record = raw as Record<string, unknown>;
    const { url } = record;
    const { title } = record;
    if (typeof url !== "string" || typeof title !== "string") {
      continue;
    }
    const type = record.type === "youtube" ? "youtube" : "link";
    const videoId =
      type === "youtube" && typeof record.videoId === "string"
        ? (youtubeVideoIdFromUrl(`https://youtu.be/${record.videoId}`) ??
          youtubeVideoIdFromUrl(
            `https://www.youtube.com/watch?v=${record.videoId}`
          ))
        : null;
    if (type === "youtube" && !videoId) {
      // A youtube embed without a valid id renders nothing - drop it.
      continue;
    }
    const description =
      typeof record.description === "string" && record.description.length <= 600
        ? record.description
        : null;
    const imageUrl =
      typeof record.imageUrl === "string" &&
      record.imageUrl.length <= 2048 &&
      /^https?:\/\//iu.test(record.imageUrl)
        ? record.imageUrl
        : null;
    const siteName =
      typeof record.siteName === "string" && record.siteName.length <= 100
        ? record.siteName
        : null;
    const worldSource =
      typeof record.worldSource === "string" && record.worldSource.length <= 32
        ? record.worldSource
        : null;
    const worldAuthor =
      typeof record.worldAuthor === "string" && record.worldAuthor.length <= 120
        ? record.worldAuthor
        : null;
    const worldKey =
      typeof record.worldKey === "string" && record.worldKey.length <= 128
        ? record.worldKey
        : null;
    const worldDiscussion =
      typeof record.worldDiscussion === "string"
        ? sanitizeEmbedUrl(record.worldDiscussion)
        : null;
    const worldPublished =
      typeof record.worldPublished === "number" &&
      Number.isFinite(record.worldPublished) &&
      record.worldPublished >= 0
        ? record.worldPublished
        : null;
    const worldPoints =
      typeof record.worldPoints === "number" &&
      Number.isInteger(record.worldPoints) &&
      record.worldPoints >= 0
        ? record.worldPoints
        : null;
    const worldComments =
      typeof record.worldComments === "number" &&
      Number.isInteger(record.worldComments) &&
      record.worldComments >= 0
        ? record.worldComments
        : null;
    embeds.push({
      description,
      imageUrl,
      siteName,
      title: title.slice(0, EMBED_TITLE_MAX_LENGTH),
      type,
      // Re-sanitize: the href must always be a clean http(s) URL no matter
      // what ended up in the column.
      url: sanitizeEmbedUrl(url) ?? url,
      videoAuthor:
        typeof record.videoAuthor === "string" &&
        record.videoAuthor.length <= 100
          ? record.videoAuthor
          : null,
      videoId,
      ...(worldSource
        ? {
            worldAuthor,
            worldComments,
            worldDiscussion,
            worldKey,
            worldPoints,
            worldPublished,
            worldSource,
          }
        : {}),
    });
  }
  return embeds;
}

/**
 * Decodes the handful of HTML entities browsers normalize inside attribute
 * values. Only used on meta-tag content we extract - never on raw HTML we
 * would render.
 */
export function decodeHtmlEntities(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll(/&#0?39;/gu, "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&nbsp;", " ")
    .replaceAll(/&#(?<code>\d+);/gu, (match, code: string) => {
      const point = Number(code);
      return Number.isInteger(point) && point > 0 && point <= 0x10_ff_ff
        ? String.fromCodePoint(point)
        : match;
    })
    .replaceAll("&amp;", "&");
}
