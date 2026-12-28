import type { PostData, UserData } from "@asm/db";
import type { ExternalPost, ExternalAuthor } from "@asm/protocols/contracts";
import {
  externalAiDeclaration,
  externalPostTopics,
} from "@asm/protocols/contracts";
import { worldFeedPost } from "@asm/ui/lib/world-stories";
import type { WorldEntry } from "@asm/ui/lib/world-stories";

import { linkFallbackLabel } from "@/lib/link-embeds/bluesky-links";
import {
  sanitizeEmbedUrl,
  youtubeVideoIdFromUrl,
} from "@/lib/link-embeds/shared";
import { blueskyMediaIsExplicit } from "@/lib/protocols/content-labels";

export type PresentedPost = PostData & {
  external?: ExternalPost;
  discoveryContext?: ExternalPost["discoveryContext"];
};

// This is a rendering model. Its external tag keeps protocol identities out of native mutations.
function baseFeedFields() {
  return {
    bookmarks: [],
    community: null,
    communityId: null,
    communityShare: null,
    embedding: [],
    embeddingFingerprint: null,
    embeddingModel: null,
    externalParent: null,
    externalParentId: null,
    hnStoryShare: undefined,
    isGust: false,
    lastAwardedShareCount: 0,
    lastAwardedViewCount: 0,
    mentions: [],
    moderated: false,
    parentPost: null,
    parentPostId: null,
    rootPostId: null,
    threadTopId: null,
    trendingScore: 0,
    viewCount: 0,
    vote: [],
  };
}
export function worldPostView(
  story: WorldEntry,
  avatarUrl: string
): PresentedPost {
  const data = worldFeedPost(story, avatarUrl);
  return {
    ...baseFeedFields(),
    ...data,
    explicitContent: false,
    semanticTags: [],
    attachments: [],
    createdAt: new Date(data.createdAt),
    user: externalAuthorView({ ...data.user, handle: data.user.username }),
  };
}
export function externalPostView(post: ExternalPost): PresentedPost {
  const aiDeclaration = externalAiDeclaration(post);
  return {
    ...baseFeedFields(),
    _count: {
      bookmarks: 0,
      comments: (post.asm?.comments ?? 0) + (post.upstreamCounts?.replies ?? 0),
      responses: post.asm?.responses ?? 0,
      vote: post.upstreamCounts?.likes ?? 0,
    },
    attachments: post.media.map((media) => ({
      ...(aiDeclaration
        ? { aiGenerated: true, aiGeneratedSource: "bluesky-label" as const }
        : {}),
      altText: media.alt,
      hasHls: media.type === "video" && post.source === "bluesky",
      height: media.height ?? null,
      id: media.url,
      thumbnailKey: media.thumbnailUrl ?? null,
      type: media.type === "video" ? "VIDEO" : "IMAGE",
      width: media.width ?? null,
    })),
    aura: 0,
    content: post.text,
    createdAt: new Date(post.createdAt),
    discoveryContext: post.discoveryContext,
    embeds: post.externalLink
      ? [
          {
            description: post.externalLink.description,
            imageUrl: post.externalLink.thumbnailUrl ?? null,
            siteName: new URL(post.externalLink.url).hostname.replace(
              /^www\./u,
              ""
            ),
            title:
              post.externalLink.title.trim() ||
              linkFallbackLabel(post.externalLink.url),
            type: youtubeVideoIdFromUrl(post.externalLink.url)
              ? "youtube"
              : "link",
            url:
              sanitizeEmbedUrl(post.externalLink.url) ?? post.externalLink.url,
            videoId: youtubeVideoIdFromUrl(post.externalLink.url),
          },
        ]
      : null,
    explicitContent: blueskyMediaIsExplicit(post),
    external: post,
    externalParent: post.quotedUri ? { uri: post.quotedUri } : null,
    id: post.id,
    networkRecommendationToken: post.networkRecommendationToken,
    recommendationSources: post.recommendationSources,
    semanticTags: externalPostTopics(post),
    tags: [],
    user: externalAuthorView(post.author),
    userId: post.author.id,
  };
}

export function externalAuthorView(
  author:
    | ExternalAuthor
    | Pick<
        ExternalAuthor,
        | "id"
        | "displayName"
        | "handle"
        | "avatarUrl"
        | "description"
        | "bannerUrl"
      >
): UserData {
  return {
    aura: 0,
    avatarUrl: author.avatarUrl ?? null,
    badge: null,
    badges: [],
    bannerUrl: author.bannerUrl ?? null,
    bio: author.description ?? null,
    communityMemberships: [],
    createdAt: new Date(0),
    customDomain: null,
    customUrls: null,
    displayName: author.displayName,
    displayUsername: null,
    followers: [],
    githubUsername: null,
    id: author.id,
    linkedinUsername: null,
    redditUsername: null,
    twitterUsername: null,
    username: author.handle,
  };
}
