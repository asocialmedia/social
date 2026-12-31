import type { ExternalMutation } from "@asm/protocols/discovery";

export function externalActionToast(input: ExternalMutation) {
  if (input.action === "bookmark") {
    return {
      description: input.active
        ? "Saved to your asocialmedia bookmarks."
        : "Removed from your bookmarks.",
      title: input.active ? "Bookmarked" : "Bookmark Removed",
    };
  }
  if (input.action === "amplify") {
    return {
      description: input.active
        ? `You boosted this ${input.uri.startsWith("https://") ? "Mastodon" : "Bluesky"} post in asocialmedia.`
        : "You can amplify it again anytime.",
      title: input.active ? "+1 Aura" : "Amplification Removed",
    };
  }
  return {
    title: input.action === "comment" ? "Eddy posted" : "Eddy deleted",
  };
}
