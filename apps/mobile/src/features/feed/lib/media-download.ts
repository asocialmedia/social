import type { FeedMedia, FeedPost } from "./feed-types";

// Save and share the original, preserving GIF animation and original video quality.
export function mediaDownloadDescriptor(
  apiBase: string,
  media: FeedMedia,
  external?: FeedPost["external"]
) {
  const base = apiBase.replace(/\/$/, "");
  if (external) {
    const index = external.media.findIndex((item) => item.url === media.id);
    if (index === -1) {
      throw new Error("Missing attachment");
    }
    if (external.source === "mastodon") {
      if (!media.id.startsWith("/api/protocols/mastodon/attachment?")) {
        throw new Error("Missing attachment");
      }
      return {
        fileName: media.type === "VIDEO" ? "mastodon.mp4" : "mastodon.jpg",
        mimeType: media.type === "VIDEO" ? "video/mp4" : "image/jpeg",
        url: new URL(media.id, base).href,
      };
    }
    const video = media.type === "VIDEO";
    return {
      fileName: video ? "bluesky.mp4" : "bluesky.jpg",
      mimeType: video ? "video/mp4" : "image/jpeg",
      url: `${base}/api/media/download/bluesky?${new URLSearchParams({
        uri: external.id,
        index: String(index),
      })}`,
    };
  }
  if (
    media.id.startsWith("https://") ||
    media.id === "." ||
    media.id === ".."
  ) {
    throw new Error("Missing source post");
  }
  const extensions: Record<string, string> = {
    "image/avif": "avif",
    "image/gif": "gif",
    "image/heic": "heic",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
  };
  const extension =
    extensions[media.mimeType ?? ""] ??
    (media.type === "VIDEO" ? "mp4" : "jpg");
  return {
    fileName: `asocialmedia-${media.id.replaceAll(/[^a-zA-Z0-9_-]/g, "")}.${extension}`,
    mimeType:
      media.mimeType ?? (media.type === "VIDEO" ? "video/mp4" : "image/jpeg"),
    url: `${base}/api/media/download/${encodeURIComponent(media.id)}`,
  };
}

// Port of web media-viewer's 429 branch: the server rate-limits media
// downloads, and expo's File.downloadFileAsync rejects an `UnableToDownload`
// error whose message carries the HTTP status. Classifying it here keeps the
// toast copy next to the download path.
export class DownloadRateLimitedError extends Error {
  constructor() {
    super("Too many downloads");
    this.name = "DownloadRateLimitedError";
  }
}

// True when a download failure is the server's 429 backpressure (or an
// already-classified instance), so the caller can ask the viewer to slow
// down instead of showing the generic failure copy.
export function isRateLimitedDownload(error: unknown): boolean {
  if (error instanceof DownloadRateLimitedError) {
    return true;
  }
  if (error instanceof Error) {
    return /\b429\b/.test(error.message);
  }
  return false;
}
