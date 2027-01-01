import type { FeedMedia } from "./feed-types";
import {
  isAudioMedia,
  isVideoMedia,
  mediaVariantUrl,
  videoPosterUrl,
} from "./media-url";

export function explicitCoverUrl(
  apiBase: string,
  media: FeedMedia
): string | null {
  if (isAudioMedia(media)) {
    return null;
  }
  return isVideoMedia(media)
    ? videoPosterUrl(apiBase, media)
    : mediaVariantUrl(apiBase, media.id, "md-webp.webp");
}

export function canBlurExplicitCover(source: {
  isAnimated?: boolean;
  mediaType: string | null;
}): boolean {
  return (
    source.isAnimated !== true &&
    !source.mediaType?.toLowerCase().includes("gif")
  );
}

export function supportsExplicitBlur(
  os: string,
  version: string | number
): boolean {
  return (
    os === "ios" ||
    os === "web" ||
    (os === "android" && typeof version === "number" && version >= 31)
  );
}

// A media attachment can also contain a third-party URL. Only our own
// generated still and poster endpoints may receive the viewer's session.
export function isPrivateCoverRequest(uri: string, apiBase: string) {
  const prefix = `${apiBase.replace(/\/+$/, "")}/api/media/`;
  return (
    prefix.startsWith("https://") &&
    uri.startsWith(prefix) &&
    /^[A-Za-z0-9_-]+(?:\?thumb=1|\/v\/md-webp\.webp\?d=4)$/.test(
      uri.slice(prefix.length)
    )
  );
}

export function coverPlaceholder(value?: string | null) {
  return value &&
    value.length <= 32_768 &&
    /^data:image\/(?:jpeg|jpg|png|webp|avif);base64,[A-Za-z0-9+/]+=*$/i.test(
      value
    )
    ? value
    : null;
}
