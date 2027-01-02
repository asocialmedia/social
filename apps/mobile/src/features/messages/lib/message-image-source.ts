// Private message media uses authenticated, account-scoped persistent caching.
// Peer-controlled external URLs must never receive the session credentials.
import { withAuthHeaders } from "@/lib/network/auth-headers";

export function messageImageSource(
  uri: string,
  apiBase: string,
  userId: string | null,
  cookie: string | null
) {
  let target: URL;
  try {
    target = new URL(uri, `${apiBase}/`);
  } catch {
    return { privateMedia: false, source: null };
  }
  if (target.protocol !== "https:" && target.protocol !== "http:") {
    return { privateMedia: false, source: null };
  }
  const privateMedia =
    target.origin === new URL(apiBase).origin &&
    target.pathname.startsWith("/api/media/");
  if (!privateMedia) {
    return { privateMedia, source: { uri: target.href } };
  }
  if (!userId || !cookie) {
    return { privateMedia, source: null };
  }
  return {
    privateMedia,
    source: {
      cacheKey: `asm-message:${userId}:${target.href}`,
      headers: withAuthHeaders({}, cookie),
      uri: target.href,
    },
  };
}

// Message attachments are immutable uploads; keep their originals across app restarts.
// This also covers GIFs, which the public feed deliberately caches only in memory.
export const MESSAGE_IMAGE_CACHE_POLICY = "memory-disk";

export function inlineMessageImage(
  url: string,
  width: number | null | undefined,
  kind: string
) {
  if (
    kind === "image" &&
    width &&
    width > 800 &&
    /^\/api\/media\/[A-Za-z0-9_-]+$/u.test(url)
  ) {
    return `${url}/v/md-webp.webp`;
  }
  return url;
}

export function videoTime(seconds?: number) {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  const total = Math.max(1, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
