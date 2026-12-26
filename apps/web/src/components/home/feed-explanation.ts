import type { DiscoveryMode } from "@asm/protocols/discovery";
import { createContext } from "react";

export const FeedExplanationContext = createContext<DiscoveryMode | null>(null);

export function explainPost(
  mode: DiscoveryMode,
  post: {
    followed: boolean;
    community?: string;
    social: boolean;
    signedIn: boolean;
  }
) {
  if (mode === "latest") {
    return "Latest shows eligible posts in time order. Your source, language and safety filters still apply.";
  }
  if (mode === "trending") {
    return "Trending highlights posts with activity such as votes, replies or bookmarks. Switch to Latest to browse by time.";
  }
  if (!post.signedIn) {
    return "For you shows a selection of public posts while you’re signed out. Switch to Latest to browse by time.";
  }
  const evidence = [];
  if (post.followed) {
    evidence.push("You follow this author.");
  }
  if (post.social) {
    evidence.push("People you follow interacted with this post.");
  }
  if (post.community) {
    evidence.push(`This post comes from a/${post.community}.`);
  }
  evidence.push(
    "For you can use follows, topic matches and past interactions to rank posts. Switch to Latest to browse by time."
  );
  return evidence.join(" ");
}
