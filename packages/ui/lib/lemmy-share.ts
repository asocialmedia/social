// Share URLs are standalone editor tokens. A longer post ID, query or
// redirect URL containing the same text is a different destination.
export function containsLemmyShare(text: string, url: string): boolean {
  return text
    .split(/\s+/u)
    .some(
      (token) =>
        token === url ||
        token.replaceAll(/^[<("'“‘]+|[>)"'”’.,!;:]+$/gu, "") === url
    );
}

export interface LemmyShare {
  url: string;
  title: string;
  author: string;
  community: string;
}

export function lemmyShareTarget(
  post: { title: string; author: string },
  url: string,
  community?: string
): LemmyShare {
  return {
    url,
    title: post.title,
    author: post.author,
    community: community || new URL(url).hostname,
  };
}

// The card stays separate from editable text until the link post is submitted.
export function lemmyShareContent(caption: string, share?: LemmyShare | null) {
  const text = caption.trim();
  if (!share || containsLemmyShare(text, share.url)) {
    return text;
  }
  return text ? `${text}\n${share.url}` : share.url;
}
