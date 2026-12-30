interface SearchTarget {
  messageId: string;
  navigationId: string;
}

// The server renders the same authenticated inbox for every selection. Only
// the client panes read these parameters. Preserve unrelated query options.
export function inboxHref(
  current: string,
  conversationId: string | null,
  target?: SearchTarget
) {
  const params = new URLSearchParams(current);
  params.delete("dm");
  params.delete("mid");
  params.delete("searchNav");
  if (conversationId) {
    params.set("c", conversationId);
    if (target) {
      params.set("mid", target.messageId);
      params.set("searchNav", target.navigationId);
    }
  } else {
    params.delete("c");
  }
  return params.size ? `/messages?${params}` : "/messages";
}
