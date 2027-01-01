export function bookmarkFeedback(saved: boolean) {
  return {
    title: saved ? "Bookmarked" : "Bookmark Removed",
    description: saved
      ? "Post saved, find it anytime in your bookmarks"
      : "Removed from your bookmarks",
    symbol: saved ? "BookmarkCheck" : "BookmarkX",
  } as const;
}

export function amplificationFeedback(active: boolean, target = "this post") {
  return active
    ? { title: "+1 Aura", description: `Amplified ${target}, nice boost!` }
    : {
        title: "Amplification Removed",
        description: "You can always amplify it again later",
      };
}

export function externalEngagementFeedback(
  action: "amplify" | "bookmark" | "comment" | "delete_comment",
  result: { amplified: boolean; bookmarked: boolean; upstream?: string }
) {
  if (result.upstream === "failed") {
    return null;
  }
  if (action === "amplify") {
    return amplificationFeedback(result.amplified);
  }
  return action === "bookmark" ? bookmarkFeedback(result.bookmarked) : null;
}
