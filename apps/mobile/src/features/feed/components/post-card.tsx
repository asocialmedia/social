import { replyRestriction } from "@asm/config/post-controls";
import { mediaReshareLabel } from "@asm/media";
import { useRecyclingState } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { Rss } from "lucide-react-native";
import { memo, useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { GestureResponderEvent } from "react-native";

import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import { authClient } from "@/features/auth/lib/auth-client";
import { ExternalAiBadge } from "@/features/feed/components/ai-generated-badge";
import { ExternalPostActions } from "@/features/feed/components/external-post-actions";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import { MastodonWarning } from "@/features/feed/components/mastodon-warning";
// Feed post card: 1:1 native port of web's feed PostCard
// (home/feedview/post-card.tsx). Same rows in the same order: community
// attribution, avatar rail with thread connector, header (name + badge +
// handle + relative date + more), clamped content with show more/less,
// meta chips for non-inline tags/mentions, media gallery, and the mobile
// action bar (vote | eddies | respond | views | share + bookmark).
//
// Card taps open the post detail screen (/posts/[postId]), mirroring web's
// card-wide navigation. Profile identity controls explicitly stop the press
// event before routing to /users/[username], so they never open the post.
import { UnavailableQuote } from "@/features/feed/components/unavailable-quote";
import { usePostNavigation } from "@/features/feed/components/use-post-navigation";
import { POST_PILL_GAP } from "@/features/home/lib/inline-content";
import { fetchPostDetail } from "@/features/post/lib/post-api";
import { postDetailCache, postDetailKey } from "@/features/post/lib/post-cache";
import { usePrefetchProfile } from "@/features/profile";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  AVATAR_RING_SHADOWS,
  AVATAR_RING_SHADOWS_DARK,
  useAppTheme,
} from "@/theme";

import {
  BioContent,
  MentionChip,
  TagChip,
} from "../../home/components/bio-content";
import { resolveAvatarWithFallback } from "../../home/components/profile-utils";
import { UserBadge } from "../../home/components/user-badge";
import { rememberExternalPost } from "../lib/external-cache";
import { feedAvatar } from "../lib/feed-avatar";
import { getPostRailColor } from "../lib/feed-rail";
import type { FeedPost } from "../lib/feed-types";
import {
  cachedFormatRelativeDate,
  extractInlineMeta,
  isBookmarkedByUser,
  getUserVote,
} from "../lib/feed-types";
import { buildMoreEntries } from "../lib/more-entries";
import { usePostLinkPreviews } from "../lib/use-post-link-previews";
import { useMediaPreviewStore } from "../state/media-preview-store";
import { useVideoCaptionsStore } from "../state/video-captions-store";
import { CommunityAttribution } from "./community-attribution";
import { ExternalAddress } from "./external-address";
import { useExternalAuthorPreview } from "./external-author-preview";
import { ExternalPostDiscussion } from "./external-post-discussion";
import { InlineEddies } from "./inline-eddies";
import { MastodonIcon } from "./mastodon-icon";
import type { MenuAnchor } from "./more-menu";
import {
  BookmarkToggle,
  CommentButton,
  MoreButton,
  RespondButton,
  ShareButton,
  ViewsBadge,
  ViewCount,
  VoteCluster,
} from "./post-actions";
import { PostComments } from "./post-comments";
import {
  CommunityShareCard,
  HNStoryCard,
  ResponseParentRow,
} from "./post-embeds";
import { PostLinkEmbeds } from "./post-link-embeds";
import {
  ActivityFeedImage,
  ExplicitGate,
  MediaGallery,
  ModeratedNotice,
} from "./post-media";
import { WorldShareCard, extractWorldEmbed } from "./world-share-card";

// Web's `line-clamp-6`: content past six laid-out lines collapses behind
// Show more. BioContent cuts on word boundaries so pills never split.
const CONTENT_CLAMP_LINES = 6;

function ThreadRail({
  hasThreadChild,
  hasThreadParent,
}: {
  hasThreadChild: boolean;
  hasThreadParent: boolean;
}) {
  const { theme } = useAppTheme();
  if (!hasThreadParent && !hasThreadChild) {
    return null;
  }
  const color = theme.cardBorder;
  if (hasThreadParent && hasThreadChild) {
    return (
      <View
        pointerEvents="none"
        style={[styles.railFull, { backgroundColor: color }]}
      />
    );
  }
  if (hasThreadParent) {
    return (
      <View
        pointerEvents="none"
        style={[styles.railStub, { backgroundColor: color }]}
      />
    );
  }
  return (
    <View
      pointerEvents="none"
      style={[styles.railTail, { backgroundColor: color }]}
    />
  );
}

interface PostCardProps {
  world?: {
    openAuthor: () => void;
    discussion: React.ReactNode;
    vote: React.ComponentProps<typeof VoteCluster>["controller"];
    respond: React.ReactNode;
    bookmark: React.ReactNode;
  };
  // Whether the card's feed/list is on screen. Backgrounded home tabs stay
  // mounted beside the active page. Undefined preserves unrestricted media
  // on detail and other surfaces that do not publish feed viewport IDs.
  active?: boolean;
  hasThreadChild: boolean;
  hasThreadParent: boolean;
  onMore: (post: FeedPost, anchor: MenuAnchor) => void;
  onOpenDetail?: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  post: FeedPost;
  showAlt?: boolean;
  showCommunity?: boolean;
  showCommunityReason?: boolean;
  viewerId: string | undefined;
}

// Memoized: lists re-render on scroll, view-count reconciles and visibility
// updates. Without memo every card re-rendered on every tick, which is the
// main scroll-jank source on long feeds.
export const PostCard = memo(
  ({
    active,
    world,
    hasThreadChild,
    hasThreadParent,
    onMore,
    onOpenDetail,
    onShare,
    post,
    showAlt = false,
    showCommunity = true,
    showCommunityReason = false,
    viewerId,
  }: PostCardProps) => {
    const { isDark, theme } = useAppTheme();
    const sourceIcon = world ? (
      <Rss
        size={16}
        color="#f97316"
        strokeWidth={2.5}
        accessibilityLabel="World RSS"
      />
    ) : null;
    const router = useRouter();
    const prefetchProfile = usePrefetchProfile();
    const [discussion, setDiscussion] = useRecyclingState<
      "closed" | "open" | "closing"
    >("closed", [post.id, viewerId]);
    const showComments = discussion === "open";
    const toggleComments = () =>
      setDiscussion((state) => (state === "open" ? "closing" : "open"));

    const apiBase = getApiBaseUrl();
    const author = post.user;
    const contextCommunity = post.community;
    const displayName = author?.displayName || author?.username || "unknown";
    const username = author?.username ?? "unknown";
    const separateAddress = Boolean(post.external && username.includes("@"));
    const { original, thumbnail } = feedAvatar(author, apiBase);
    const [failedAvatar, setFailedAvatar] = useRecyclingState<string | null>(
      null,
      [post.id, original]
    );
    const avatarUri = failedAvatar === thumbnail ? original : thumbnail;

    const requireLogin = () => {
      router.push("/(auth)/login");
    };

    // Card-wide navigation, mirroring web's handleCardClick (interactive
    // targets opt out by living outside the Pressable below).
    const navigateOnce = usePostNavigation();
    const openMedia = (index: number) => {
      if (useMediaPreviewStore.getState().request) {
        return;
      }
      navigateOnce(() => {
        if (post.external) {
          rememberExternalPost(post.external, viewerId ?? "guest");
          router.push({
            pathname: "/external-media",
            params: { uri: post.external.id, index: String(index) },
          });
          return;
        }
        postDetailCache.seed(postDetailKey(post.id, viewerId, apiBase), post);
        router.push({
          pathname: "/posts/[postId]/media/[index]",
          params: { postId: post.id, index: String(index) },
        });
      });
    };
    const openDetail = () =>
      navigateOnce(() => {
        // The release of a media hold must never navigate the card behind its drawer.
        if (useMediaPreviewStore.getState().request) {
          return;
        }
        if (post.external) {
          router.push({
            params: { uri: post.external.id },
            pathname: "/external-post",
          });
          return;
        }
        if (onOpenDetail) {
          onOpenDetail(post);
          return;
        }
        // Full id: the backend only resolves an 8-char prefix when it matches
        // exactly one post, so truncating turns colliding prefixes into 404s.
        void warmDetail();
        router.push({
          params: { postId: post.id },
          pathname: "/posts/[postId]",
        });
      });
    const warmDetail = async () => {
      const key = postDetailKey(post.id, viewerId, apiBase);
      postDetailCache.seed(key, post);
      try {
        await postDetailCache.load(key, async () => {
          const cookie = await authClient.getCookie();
          return fetchPostDetail(post.id, { apiBase, cookie });
        });
      } catch {
        // The detail screen handles request failures; the feed remains usable.
      }
    };
    const openAuthor = (event: GestureResponderEvent) => {
      event.stopPropagation();
      if (world) {
        world.openAuthor();
        return;
      }
      if (post.external) {
        router.push({
          params: { actor: post.external.author.id },
          pathname: "/external-profile",
        });
        return;
      }
      if (!author?.username) {
        return;
      }
      router.push({
        params: { username: author.username },
        pathname: "/users/[username]",
      });
    };

    // Warms the profile cache on touch-down so the route usually mounts with data
    // already in flight, which is what lets it paint content instead of a
    // skeleton. Cheap when the profile is cached: the hook returns immediately.
    const prefetchAuthor = () => {
      if (!post.external && !world) {
        prefetchProfile(author?.username);
      }
    };

    const inline = useMemo(
      () => extractInlineMeta(post.content ?? ""),
      [post.content]
    );
    const extraTags = (post.tags ?? []).filter(
      (tag) => !inline.tags.has(tag.name.toLowerCase())
    );
    const extraMentions = (post.mentions ?? []).filter((mention) =>
      mention.user?.username
        ? !inline.usernames.has(mention.user.username.toLowerCase())
        : true
    );
    const hasMeta = extraTags.length > 0 || extraMentions.length > 0;
    const attachments = Array.isArray(post.attachments) ? post.attachments : [];
    const attribution = attachments
      .map(mediaReshareLabel)
      .find((label) => label !== null);
    // Stored link embeds (YouTube players + OG cards) render below the media
    // in one gated column, like web's mediaAndEmbeds block. Bluesky posts
    // often arrive with no stored embeds, so the hook backfills the single
    // missing card through the shared preview resolver (web's
    // usePostLinkPreviews), unresolved title/site first, resolved card after.
    const { embeds: linkEmbeds } = usePostLinkPreviews(
      post.embeds,
      post.external
    );
    const worldEmbed = extractWorldEmbed(linkEmbeds);
    const plainEmbeds = worldEmbed
      ? linkEmbeds.filter((embed) => embed.url !== worldEmbed.url)
      : linkEmbeds;
    const hasMediaOrEmbeds = attachments.length > 0 || plainEmbeds.length > 0;
    // Keep short text rows in one layer. Large or interactive media stay live.
    const cacheRow =
      !hasMediaOrEmbeds &&
      !worldEmbed &&
      discussion === "closed" &&
      !post.external?.quote &&
      !post.parentPostId &&
      !post.recommendationSources?.length &&
      (post.content?.length ?? 0) < 320 &&
      !hasMeta;
    const commentCount = post._count?.comments ?? 0;
    const responseCount = post._count?.responses ?? 0;
    const railColor = getPostRailColor(post, isDark);
    // Posts with no overflow entries hide the trigger instead of opening an
    // empty menu. The placeholder keeps the header row height stable so the
    // name stays top-aligned with the avatar.
    const showCaptionsForMenu = useVideoCaptionsStore(
      (state) => state.showCaptions
    );
    const hasOverflow = useMemo(
      () =>
        buildMoreEntries({
          post,
          showCaptions: showCaptionsForMenu,
          showingAlt: showAlt,
          viewerId,
        }).length > 0,
      [post, showAlt, showCaptionsForMenu, viewerId]
    );

    return (
      <View
        renderToHardwareTextureAndroid={cacheRow}
        style={[
          styles.card,
          {
            paddingBottom: hasThreadChild ? 8 : 16,
            paddingTop: hasThreadParent ? 8 : 16,
          },
        ]}
      >
        {railColor ? (
          <View
            pointerEvents="none"
            style={[styles.leftRail, { backgroundColor: railColor }]}
          />
        ) : null}
        <Pressable
          accessibilityLabel={`Open post by ${username}`}
          accessibilityRole="link"
          testID={`post-${post.id}`}
          onPress={openDetail}
          style={({ pressed }) => (pressed ? styles.cardPressed : undefined)}
        >
          {!hasThreadParent &&
          (post.parentPostId || post.externalParent || post.external?.quote) ? (
            <ResponseParentRow post={post} />
          ) : null}

          {post.external?.boostedBy ? (
            <Pressable
              accessibilityRole="link"
              onPress={(event) => {
                event.stopPropagation();
                const actor = post.external?.boostedBy?.id;
                if (actor) {
                  router.push({
                    pathname: "/external-profile",
                    params: { actor },
                  });
                }
              }}
              style={styles.boostRow}
            >
              <MastodonIcon />
              <Text
                style={[
                  styles.recommendationText,
                  { flexShrink: 1 },
                  { color: theme.dividerText },
                ]}
              >
                Boosted by @{post.external.boostedBy.handle}
              </Text>
            </Pressable>
          ) : null}
          {post.recommendationSources?.length ? (
            <View style={styles.recommendationRow}>
              <Text
                style={[
                  styles.recommendationText,
                  { color: theme.dividerText },
                ]}
              >
                {post.recommendationSources.some(
                  (person) => person.action === "like"
                )
                  ? "Liked by people you follow · "
                  : "Amplified by "}
                {post.recommendationSources.map((person, index) => (
                  <Text key={person.id}>
                    {index ? ", " : ""}
                    <Text
                      accessibilityRole="link"
                      onPress={(event) => {
                        event.stopPropagation();
                        if (person.id.startsWith("did:")) {
                          router.push({
                            params: { actor: person.id },
                            pathname: "/external-profile",
                          });
                          return;
                        }
                        router.push({
                          params: { username: person.username },
                          pathname: "/users/[username]",
                        });
                      }}
                      style={styles.recommendationLink}
                    >
                      {person.displayName || person.username}
                    </Text>
                  </Text>
                ))}
                {" · Following"}
              </Text>
            </View>
          ) : null}

          {contextCommunity && showCommunity ? (
            <CommunityAttribution
              accentColor={contextCommunity.accentColor}
              id={contextCommunity.id}
              name={contextCommunity.name}
              reason={Boolean(post.community) && showCommunityReason}
              slug={contextCommunity.slug}
            />
          ) : null}

          <View style={styles.mainRow}>
            <View style={styles.rail}>
              <ThreadRail
                hasThreadChild={hasThreadChild}
                hasThreadParent={
                  hasThreadParent || Boolean(post.external?.quote)
                }
              />
              <View style={styles.chromeTexture}>
                <Pressable
                  accessibilityLabel={`Open ${author?.displayName || username}'s profile`}
                  accessibilityRole="link"
                  disabled={!author?.username}
                  onPress={openAuthor}
                  onPressIn={prefetchAuthor}
                  style={styles.avatarLink}
                >
                  <ActivityFeedImage
                    postId={post.id}
                    cachePolicy={imageCachePolicy(avatarUri)}
                    contentFit="cover"
                    recyclingKey={
                      failedAvatar === original
                        ? "avatar-placeholder"
                        : avatarUri
                    }
                    transition={Platform.OS === "android" ? 0 : 150}
                    onError={() => setFailedAvatar(avatarUri)}
                    source={
                      failedAvatar === original
                        ? avatarPlaceholder
                        : { uri: avatarUri }
                    }
                    style={[styles.avatar, { backgroundColor: theme.cardBg }]}
                  />
                  <View
                    pointerEvents="none"
                    style={[
                      styles.avatarRing,
                      // Draw the Android lip as a border instead of blurring multiple inset masks.
                      Platform.OS === "android"
                        ? {
                            borderWidth: 1,
                            borderColor: isDark
                              ? "rgba(255,255,255,0.12)"
                              : "rgba(255,255,255,0.5)",
                            borderTopColor: isDark
                              ? "rgba(255,255,255,0.22)"
                              : "rgba(255,255,255,0.7)",
                            boxShadow: isDark
                              ? "0 0 0 1px rgba(45,50,60,0.95)"
                              : "0 0 0 1px rgba(0,0,0,0.14)",
                          }
                        : {
                            boxShadow: isDark
                              ? AVATAR_RING_SHADOWS_DARK
                              : AVATAR_RING_SHADOWS,
                          },
                    ]}
                  />
                </Pressable>
              </View>
            </View>

            <View style={styles.content}>
              <View style={styles.chromeTexture}>
                <View style={styles.headerRow}>
                  <View style={styles.headerLeft}>
                    <Pressable
                      accessibilityLabel={
                        world
                          ? `Open the RSS feed from ${displayName} on World`
                          : `Open ${displayName}'s profile`
                      }
                      accessibilityRole="link"
                      disabled={!author?.username}
                      onLongPress={
                        post.external
                          ? () =>
                              useExternalAuthorPreview
                                .getState()
                                .open(post.external?.author.id ?? "")
                          : undefined
                      }
                      onPress={openAuthor}
                      onPressIn={prefetchAuthor}
                      style={styles.authorIdentity}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.name, { color: theme.inputText }]}
                      >
                        {displayName}
                      </Text>
                      {sourceIcon ??
                        (post.external ? (
                          <ExternalSourceIcon source={post.external.source} />
                        ) : (
                          <UserBadge
                            badge={author?.badge}
                            badges={author?.badges}
                            communityRoles={author?.communityMemberships}
                          />
                        ))}
                      {separateAddress ? null : (
                        <Text
                          numberOfLines={1}
                          style={[styles.handle, { color: theme.dividerText }]}
                        >
                          @{username}
                        </Text>
                      )}
                    </Pressable>
                    <Text style={[styles.dot, { color: theme.dividerText }]}>
                      ·
                    </Text>
                    <Text style={[styles.date, { color: theme.dividerText }]}>
                      {cachedFormatRelativeDate(post.createdAt)}
                      {post.editedAt ? " · Edited" : ""}
                    </Text>
                  </View>
                  {/* Web's header buttons carry -my-1 so the text row sets the row
                height and the name stays top-aligned with the avatar. */}
                  <View style={styles.moreFix}>
                    {post.external ||
                    (author && author.id !== viewerId) ||
                    hasOverflow ? (
                      <MoreButton onPress={(anchor) => onMore(post, anchor)} />
                    ) : (
                      <View
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                        style={styles.morePlaceholder}
                      />
                    )}
                  </View>
                </View>
                {separateAddress ? (
                  <ExternalAddress
                    handle={username}
                    onPress={openAuthor}
                    onLongPress={() => {
                      if (post.external) {
                        useExternalAuthorPreview
                          .getState()
                          .open(post.external.author.id);
                      }
                    }}
                  />
                ) : null}
              </View>

              {post.moderated ? (
                <ModeratedNotice />
              ) : (
                <>
                  {post.content ? (
                    <View style={styles.body}>
                      <BioContent
                        sourceProvider={post.external?.source}
                        sourceSegments={post.external?.segments}
                        apiBase={apiBase}
                        bio={post.content}
                        clampLines={CONTENT_CLAMP_LINES}
                      />
                    </View>
                  ) : null}

                  {!attachments.length && post.external ? (
                    <ExternalAiBadge post={post.external} />
                  ) : null}
                  {hasMeta ? (
                    <View style={styles.meta}>
                      {extraTags.map((tag) => (
                        <TagChip key={tag.id} tag={tag.name} />
                      ))}
                      {extraMentions.map((mention, index) => (
                        <MentionChip
                          avatarUrl={
                            mention.user
                              ? resolveAvatarWithFallback(
                                  mention.user.avatarUrl,
                                  apiBase,
                                  mention.user.username || mention.user.id
                                )
                              : null
                          }
                          key={mention.user?.id ?? index}
                          username={mention.user?.username ?? "unknown"}
                        />
                      ))}
                    </View>
                  ) : null}

                  {post.hnStoryShare ? <HNStoryCard post={post} /> : null}
                  {worldEmbed ? (
                    <View style={{ marginTop: 10 }}>
                      <WorldShareCard embed={worldEmbed} />
                    </View>
                  ) : null}
                  {post.communityShare ? (
                    <CommunityShareCard post={post} />
                  ) : null}

                  {hasMediaOrEmbeds ? (
                    <View
                      style={[
                        styles.media,
                        // Web's media rule: a roomier top gap only when the post
                        // opens straight into attachment media.
                        { marginTop: post.content?.trim() ? 10 : 14 },
                      ]}
                    >
                      {post.explicitContent ? (
                        <ExplicitGate
                          apiBase={apiBase}
                          attachments={attachments}
                          revealKey={post.id}
                        >
                          <View style={styles.mediaColumn}>
                            {attachments.length > 0 ? (
                              <MediaGallery
                                post={post}
                                active={active}
                                apiBase={apiBase}
                                attachments={attachments}
                                onPressMedia={openMedia}
                                postId={post.id}
                              />
                            ) : null}
                            <PostLinkEmbeds
                              apiBase={apiBase}
                              embeds={plainEmbeds}
                              postId={post.id}
                              largeMedia={Boolean(world)}
                              siteIconUrl={
                                world
                                  ? (author?.avatarUrl ?? undefined)
                                  : undefined
                              }
                            />
                          </View>
                        </ExplicitGate>
                      ) : (
                        <View style={styles.mediaColumn}>
                          {attachments.length > 0 ? (
                            <MediaGallery
                              post={post}
                              active={active}
                              apiBase={apiBase}
                              attachments={attachments}
                              onPressMedia={openMedia}
                              postId={post.id}
                            />
                          ) : null}
                          <PostLinkEmbeds
                            apiBase={apiBase}
                            embeds={plainEmbeds}
                            postId={post.id}
                            largeMedia={Boolean(world)}
                            siteIconUrl={
                              world
                                ? (author?.avatarUrl ?? undefined)
                                : undefined
                            }
                          />
                        </View>
                      )}
                      {attribution ? (
                        <Text
                          style={[styles.altText, { color: theme.dividerText }]}
                        >
                          {attribution}
                        </Text>
                      ) : null}
                      {showAlt
                        ? attachments
                            .filter((media) => media.altText)
                            .map((media) => (
                              <Text
                                key={media.id}
                                style={[
                                  styles.altText,
                                  { color: theme.dividerText },
                                ]}
                              >
                                ALT: {media.altText}
                              </Text>
                            ))
                        : null}
                    </View>
                  ) : null}

                  {post.external?.warning?.hasText ? (
                    <MastodonWarning
                      key={JSON.stringify([
                        viewerId,
                        post.external.id,
                        post.external.revision,
                      ])}
                      post={post.external}
                    />
                  ) : null}
                  {post.external?.unavailableQuote ? (
                    <View className="mt-3">
                      <UnavailableQuote
                        key={JSON.stringify([
                          viewerId,
                          post.external.id,
                          post.external.revision,
                        ])}
                        post={post}
                        source={post.external}
                      />
                    </View>
                  ) : null}
                </>
              )}

              <View style={styles.chromeTexture}>
                {post.external ? (
                  <ExternalPostActions
                    key={post.external.id}
                    post={post.external}
                    discussionExpanded={showComments}
                    onDiscussion={toggleComments}
                    onShare={() => onShare(post)}
                  />
                ) : (
                  <View style={styles.actions}>
                    <VoteCluster
                      controller={world?.vote}
                      aura={post.aura ?? 0}
                      authorName={displayName}
                      onRequireLogin={requireLogin}
                      postId={post.id}
                      userVote={getUserVote(post)}
                      viewerId={viewerId ?? null}
                    />
                    <CommentButton
                      count={commentCount}
                      onPress={toggleComments}
                    />
                    {world?.respond ?? (
                      <RespondButton count={responseCount} post={post} />
                    )}
                    {world && post.viewCount !== undefined && (
                      <ViewCount
                        label="Publisher views"
                        count={post.viewCount}
                      />
                    )}
                    {!world && (
                      <ViewsBadge
                        count={post.viewCount ?? 0}
                        postId={post.id}
                      />
                    )}
                    <View style={styles.actionCluster}>
                      <ShareButton onPress={() => onShare(post)} />
                      {world?.bookmark ?? (
                        <BookmarkToggle
                          initialBookmarked={isBookmarkedByUser(post, viewerId)}
                          onRequireLogin={requireLogin}
                          postId={post.id}
                          viewerId={viewerId ?? null}
                        />
                      )}
                    </View>
                  </View>
                )}
              </View>
            </View>
          </View>
        </Pressable>

        {/* Eddies own the full card width below the body (web's FeedComments
          sits outside the padded content column, not indented by the rail). */}
        {discussion === "closed" ? null : (
          <InlineEddies
            open={showComments}
            onClosed={() =>
              setDiscussion((state) => (state === "closing" ? "closed" : state))
            }
          >
            {post.external ? (
              <ExternalPostDiscussion post={post.external} variant="feed" />
            ) : (
              (world?.discussion ?? (
                <PostComments
                  restriction={replyRestriction(post, viewerId)}
                  postId={post.id}
                  tight={hasThreadChild}
                  viewerId={viewerId}
                />
              ))
            )}
          </InlineEddies>
        )}
      </View>
    );
  }
);
PostCard.displayName = "PostCard";

const styles = StyleSheet.create({
  actionCluster: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  actions: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 12,
    width: "100%",
  },
  altText: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    marginTop: 6,
  },
  authorIdentity: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    gap: 6,
    minWidth: 0,
  },
  avatar: {
    borderRadius: 12,
    height: 36,
    width: 36,
    zIndex: 1,
  },
  avatarLink: {
    height: 36,
    width: 36,
  },
  avatarRing: {
    borderRadius: 12,
    bottom: 0,
    height: 36,
    left: 0,
    position: "absolute",
    top: 0,
    width: 36,
  },
  body: {
    marginTop: 4,
  },
  card: {
    paddingHorizontal: 16,
    position: "relative",
  },
  cardPressed: {
    opacity: 0.94,
  },
  // Leave room for shadow bleed without allocating a hardware layer per control.
  chromeTexture: {
    margin: -4,
    padding: 4,
  },
  content: {
    flex: 1,
    minWidth: 0,
  },
  date: {
    flexShrink: 0,
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
  },
  dot: {
    flexShrink: 0,
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
  },
  handle: {
    flexShrink: 1,
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    minWidth: 0,
  },
  headerLeft: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 6,
    minWidth: 0,
  },
  headerRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
  },
  leftRail: {
    bottom: 0,
    left: 0,
    position: "absolute",
    top: 0,
    width: 2,
    zIndex: 10,
  },
  mainRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 12,
  },
  media: {
    marginTop: 10,
  },
  mediaColumn: {
    gap: 10,
  },
  meta: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: POST_PILL_GAP,
    marginTop: 10,
  },
  moreFix: {
    marginVertical: -4,
  },
  morePlaceholder: {
    height: 28,
    width: 28,
  },
  name: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
    minWidth: 0,
  },
  rail: {
    alignItems: "center",
    alignSelf: "stretch",
    position: "relative",
    width: 36,
  },
  railFull: {
    bottom: -8,
    left: "50%",
    marginLeft: -1,
    position: "absolute",
    top: -8,
    width: 2,
  },
  railStub: {
    height: 26,
    left: "50%",
    marginLeft: -1,
    position: "absolute",
    top: -8,
    width: 2,
  },
  railTail: {
    bottom: -8,
    left: "50%",
    marginLeft: -1,
    position: "absolute",
    top: 18,
    width: 2,
  },
  recommendationLink: {
    fontFamily: "SofiaProMed",
  },
  boostRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 8,
  },
  recommendationRow: {
    marginBottom: 8,
  },
  recommendationText: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 16,
  },
});

export { styles as postCardStyles };
