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
