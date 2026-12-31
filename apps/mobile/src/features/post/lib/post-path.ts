// Native route helpers for the post detail + media screens.
// Mirrors web lib/posts/post-url short-id behavior: native routes accept
// either the full id or the 8-char short prefix. In-app navigation always
// uses the full id (the backend 404s a prefix that matches more than one
// post); the short form is only for external share URLs, which web
// resolves the same way.

export function getShortPostId(id: string): string {
  if (!id) {
    return "";
  }
  return id.length > 8 ? id.slice(0, 8) : id;
}

export function getPostDetailPath(post: { id: string }): string {
  return `/posts/${getShortPostId(post.id)}` as const;
}

export function getPostMediaDetailPath(
  post: { id: string },
  index: number
): string {
  return `/posts/${getShortPostId(post.id)}/media/${index}` as const;
}

// The [index] segment must be a strictly decimal non-negative integer, like
// web's INDEX_SEGMENT_PATTERN, so suffixes like "3abc" never resolve.
export function parseMediaIndexParam(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }
  if (!/^\d+$/.test(value)) {
    return null;
  }
  const parsed = Math.trunc(Number(value));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function resolvePostMediaIndex(
  attachments: readonly { id: string }[] | undefined,
  initialIndex: number,
  mediaId?: string
): number | null {
  if (!attachments?.length) {
    return null;
  }
  const matched = mediaId
    ? attachments.findIndex((entry) => entry.id === mediaId)
    : -1;
  return matched >= 0
    ? matched
    : Math.min(Math.max(0, initialIndex), attachments.length - 1);
}

export function postMediaHref(
  postId: string,
  index: number,
  externalUri?: string
) {
  if (externalUri) {
    return {
      pathname: "/external-media",
      params: { uri: externalUri, index: String(index) },
    } as const;
  }
  return {
    pathname: "/posts/[postId]/media/[index]",
    params: { postId, index: String(index) },
  } as const;
}
