import { FlashList } from "@shopify/flash-list";
import type { FlashListRef } from "@shopify/flash-list";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import {
  CornerDownRight,
  Eye,
  FileText,
  Flame,
  Play,
  Trash2,
  Volume2,
} from "lucide-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps } from "react";
import type {
  ViewInstance,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ViewStyle,
} from "react-native";
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";

import noMediaImage from "@/assets/images/nomedia.png";
import noSearchImage from "@/assets/images/nosearch.png";
import notFoundImage from "@/assets/images/notfound.png";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { authClient } from "@/features/auth/lib/auth-client";
import { deleteEddie } from "@/features/composer/lib/publish-api";
import { DeleteEddieDialog } from "@/features/eddies/components/delete-eddie-dialog";
import { ExploreBadge } from "@/features/explore/components/explore-badge";
import { ConcealedMediaCover } from "@/features/feed/components/concealed-media-cover";
import {
  MoreMenu,
  buildMoreEntries,
} from "@/features/feed/components/more-menu";
import type {
  MenuAnchor,
  MoreAction,
  MoreMenuEntry,
} from "@/features/feed/components/more-menu";
import { MoreButton } from "@/features/feed/components/post-actions";
import { PostCard } from "@/features/feed/components/post-card";
import { PostLinkEmbeds } from "@/features/feed/components/post-link-embeds";
import { ExplicitGate } from "@/features/feed/components/post-media";
import {
  ShareSheet,
  getSharePostUrl,
} from "@/features/feed/components/share-sheet";
import { usePostNavigation } from "@/features/feed/components/use-post-navigation";
import { usePostOverflow } from "@/features/feed/components/use-post-overflow";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import {
  isAudioMedia,
  isVideoMedia,
  mediaImageUrl,
  mediaPosterUrl,
} from "@/features/feed/lib/media-url";
import { useLinkPreviews } from "@/features/feed/lib/use-link-previews";
import { useMediaPreviewStore } from "@/features/feed/state/media-preview-store";
import { GustRowCard } from "@/features/gusts/components/gust-row-card";
import { BioContent } from "@/features/home/components/bio-content";
import { getAuraFlameStyle } from "@/features/home/components/profile-utils";
import { UserBadge } from "@/features/home/components/user-badge";
import { fetchPostDetail } from "@/features/post/lib/post-api";
import { formatNumber } from "@/lib/format/format-number";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { mergeProfileActivity } from "../lib/profile-activity-order";
import type { ProfileFeedItem, ProfileFeedRow } from "../lib/profile-feed-rows";
import { chunkFeedRows, shouldPinTabs } from "../lib/profile-feed-rows";
import type { ProfileViewTab } from "../lib/profile-tab-memory";
import type {
  ProfileFeedView,
  ProfileMedia,
  ProfileReply,
} from "../lib/profile-view-model";
import { mediaTileAspect } from "../lib/profile-view-model";
import type { ExternalProfileActivity } from "../lib/use-external-profile-activity";
import { ExternalActivityCard } from "./external-activity-card";
import {
  ProfileExternalErrorLine,
  ProfileFeedErrorNotice,
} from "./profile-activity-notice";
import { ProfileTabSkeleton } from "./profile-tab-skeleton";

function isMediaFeed(
  feed: ProfileFeedView
): feed is Extract<ProfileFeedView, { kind: "media" }> {
  return feed.kind === "media";
}

function isReplyFeed(
  feed: ProfileFeedView
): feed is Extract<ProfileFeedView, { kind: "replies" }> {
  return feed.kind === "replies";
}

function feedItems(feed: ProfileFeedView): ProfileFeedItem[] {
  if (isMediaFeed(feed)) {
    return feed.media.map((value) => ({ kind: "media", value }));
  }
  if (isReplyFeed(feed)) {
    return feed.replies.map((value) => ({ kind: "reply", value }));
  }
  return feed.posts.map((value) => ({ kind: "post", value }));
}

function openPostRoute(
  router: ReturnType<typeof useRouter>,
  postId: string
): void {
  // Full id: truncated prefixes 404 when they match more than one post.
  router.push({ params: { postId }, pathname: "/posts/[postId]" });
}

// The tab-wide states shown above the rows. Amplified and Eddies merge two
// sources, so the screen works their state out (see profileActivityState) and
// passes it in; every other tab reads it straight off the feed status.
type ProfileTabStateKind = "error" | "none" | "skeleton";

function tabStateOf(feed: ProfileFeedView): ProfileTabStateKind {
  if (feed.status === "loading" || feed.status === "idle") {
    return "skeleton";
  }
  return feed.status === "error" ? "error" : "none";
}

function ProfileTabState({
  onRetry,
  state,
  tab,
}: {
  onRetry: () => void;
  state: ProfileTabStateKind;
  tab: ProfileViewTab;
}) {
  const { theme } = useAppTheme();
  if (state === "skeleton") {
    // A skeleton, not a spinner. This renders below an already-settled header
    // and a settled tab strip, so a spinner would blink in the middle of a
    // stable screen every time a tab is switched. The placeholder is shaped per
    // tab so the layout does not jump when the data lands.
    return <ProfileTabSkeleton tab={tab} />;
  }
  if (state === "error") {
    return (
      <View style={styles.empty}>
        <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
          Couldn't load this tab
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={[
            styles.retry,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <Text style={{ color: theme.inputText }}>Try again</Text>
        </Pressable>
      </View>
    );
  }
  return null;
}

const EMPTY_TAB_TITLES: Record<ProfileViewTab, string> = {
  amplified: "No amplified posts yet",
  eddies: "No replies yet",
  gusts: "No Gusts yet",
  media: "No media yet",
  posts: "No posts yet",
  responses: "No responses yet",
};

const EMPTY_TAB_DESCRIPTIONS: Record<ProfileViewTab, string> = {
  amplified: "Posts this profile has amplified will show up here.",
  eddies: "When this profile replies to a post, the replies will show up here.",
  gusts: "Short-form video content from this profile will appear here.",
  media: "Media from this profile's posts will show up here",
  posts: "Share something to get the conversation started.",
  responses: "Replies from this profile will show up here.",
};

const CAUGHT_UP_NOTES: Record<ProfileViewTab, string> = {
  amplified: "You've seen every amplified post from this profile.",
  eddies: "You've seen every reply from this profile.",
  gusts: "You've seen every Gust from this profile.",
  media: "You've seen all the media from this profile.",
  posts: "You've seen every post from this profile.",
  responses: "You've seen every response from this profile.",
};

const AUDIO_WAVEFORM_BARS = [
  0.35, 0.6, 0.45, 0.85, 0.7, 1, 0.65, 0.9, 0.5, 0.75, 0.4, 0.65, 0.3, 0.55,
];

function FeedCaughtUp({ note }: { note?: string }) {
  const { theme } = useAppTheme();
  return (
    <View style={styles.caughtUpContainer}>
      <Image
        contentFit="contain"
        source={noSearchImage}
        style={styles.caughtUpImage}
      />
      <View style={styles.caughtUpTextWrap}>
        <Text style={[styles.caughtUpTitle, { color: theme.inputText }]}>
          You're all caught up
        </Text>
        <Text style={[styles.caughtUpNote, { color: theme.dividerText }]}>
          {note ?? "You've seen everything here."}
        </Text>
      </View>
    </View>
  );
}

function EmptyProfileTab({
  isOwnProfile,
  tab,
}: {
  isOwnProfile?: boolean;
  tab: ProfileViewTab;
}) {
  const { theme } = useAppTheme();
  const isMedia = tab === "media" || tab === "gusts";
  const image = isMedia ? noMediaImage : notFoundImage;
  const title = EMPTY_TAB_TITLES[tab] ?? "No items yet";
  let description =
    EMPTY_TAB_DESCRIPTIONS[tab] ?? "There is nothing to show here yet.";

  if (tab === "responses" && isOwnProfile) {
    description = "Replies you post to other fleets will show up here.";
  }

  return (
    <View style={styles.empty}>
      <Image contentFit="contain" source={image} style={styles.emptyImage} />
      <View style={styles.emptyTextWrap}>
        <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
          {title}
        </Text>
        <Text style={[styles.emptyCopy, { color: theme.dividerText }]}>
          {description}
        </Text>
      </View>
    </View>
  );
}

// Web's profile Gusts tab is a 9:16 poster grid (two columns): each tile
// carries the Gust chip, a two-line content clamp over a bottom scrim, and the
// view and aura counts. Tapping opens the reel viewer at that gust.
// Memoized: grids re-render on scroll and tab switches, and unmemoized tiles
// were a large share of profile tab jank.
const GustGridTile = memo(
  ({ onOpen, post }: { onOpen: (post: FeedPost) => void; post: FeedPost }) => {
    const apiBase = getApiBaseUrl();
    const video = post.attachments?.find(
      (attachment) => attachment.type === "VIDEO"
    );
    const image = post.attachments?.find(
      (attachment) => attachment.type !== "VIDEO"
    );
    const flame = getAuraFlameStyle(post.aura ?? 0);
    const author = post.user?.displayName || post.user?.username || "this Gust";
    let source: { uri: string } | null = null;
    if (video) {
      source = { uri: mediaPosterUrl(apiBase, video.id) };
    } else if (image) {
      source = { uri: mediaImageUrl(apiBase, image) };
    }
    const previewMedia = video ?? image;
    let preview = (
      <View style={[styles.gustGridImage, styles.gustGridFallback]} />
    );
    if (source) {
      preview = (
        <Image
          contentFit="cover"
          source={source}
          style={styles.gustGridImage}
        />
      );
    }
    if (post.explicitContent && previewMedia) {
      preview = (
        <ConcealedMediaCover
          accessibilityLabel="Blurred explicit media preview"
          apiBase={apiBase}
          media={previewMedia}
        />
      );
    }
    return (
      <Pressable
        accessibilityLabel={`Open Gust by ${author}`}
        accessibilityRole="button"
        onPress={() => onOpen(post)}
        style={styles.gustGridTile}
      >
        {preview}
        <ExploreBadge kind="gust" style={styles.gustGridChip} />
        <LinearGradient
          colors={["transparent", "rgba(0,0,0,0.45)", "rgba(0,0,0,0.85)"]}
          locations={[0, 0.4, 1]}
          pointerEvents="none"
          style={styles.gustGridScrim}
        >
          {post.content ? (
            <Text numberOfLines={2} style={styles.gustGridContent}>
              {post.content}
            </Text>
          ) : null}
          <View style={styles.gustGridMetrics}>
            <View style={styles.gustGridMetric}>
              <Eye color="rgba(255,255,255,0.85)" size={11} />
              <Text style={styles.gustGridMetricText}>
                {formatNumber(post.viewCount ?? 0)}
              </Text>
            </View>
            <View style={styles.gustGridMetric}>
              <Flame
                color={flame.color}
                fill={flame.filled ? flame.color : "none"}
                size={11}
              />
              <Text style={styles.gustGridMetricText}>
                {formatNumber(post.aura ?? 0)}
              </Text>
            </View>
          </View>
        </LinearGradient>
      </Pressable>
    );
  }
);
GustGridTile.displayName = "GustGridTile";

function renderMediaContent({
  fallbackText,
  isAudio,
  isGenericFile,
  moderated,
  showFallback,
  source,
  theme,
}: {
  fallbackText: string;
  isAudio: boolean;
  isGenericFile: boolean;
  moderated: boolean;
  showFallback: boolean;
  source: { uri: string } | null;
  theme: { cardBg: string; dividerText: string };
}) {
  if (isAudio && !moderated) {
    return (
      <View
        style={[styles.mediaAudioContainer, { backgroundColor: theme.cardBg }]}
      >
        <View style={styles.mediaAudioBadge}>
          <LinearGradient
            colors={["#ff9500", "#e65500"]}
            end={{ x: 0.5, y: 1 }}
            start={{ x: 0.5, y: 0 }}
            style={styles.mediaBadgeGradient}
          >
            <Volume2 color="#ffffff" size={11} />
          </LinearGradient>
        </View>
        <View style={styles.waveformContainer}>
          {AUDIO_WAVEFORM_BARS.map((height, idx) => (
            <View
              key={idx}
              style={[
                styles.waveformBar,
                {
                  height: `${Math.round(height * 100)}%`,
                  opacity: 0.6 + height * 0.4,
                },
              ]}
            />
          ))}
        </View>
      </View>
    );
  }

  if (isGenericFile && !moderated) {
    return (
      <View style={styles.mediaGenericContainer}>
        <FileText color="#f97316" size={28} />
        <Text
          numberOfLines={1}
          style={[styles.mediaFallbackText, { color: theme.dividerText }]}
        >
          {fallbackText}
        </Text>
      </View>
    );
  }

  if (showFallback || !source) {
    return (
      <View style={[styles.mediaImage, styles.mediaFallback]}>
        <Text style={styles.mediaFallbackText}>{fallbackText}</Text>
      </View>
    );
  }

  return <Image contentFit="cover" source={source} style={styles.mediaImage} />;
}

// Media tile with 1:1 parity with web's media-gallery. Video items display the
// 3D orange play button badge, audio items show waveform visualizer bars, and
// the tile frame uses rounded corners matching web's responsive layout.
// Memoized for grid scroll performance.
const MediaTile = memo(
  ({
    item,
    onOpen,
  }: {
    item: ProfileMedia;
    onOpen: (item: ProfileMedia) => void;
  }) => {
    const { theme } = useAppTheme();
    const apiBase = getApiBaseUrl();
    const tileRef = useRef<ViewInstance>(null);
    const router = useRouter();
    const holdOpened = useRef(false);
    const aspectRatio = mediaTileAspect(item);
    const isImage = item.type === "IMAGE";
    const isVideo = isVideoMedia(item);
    const isAudio = isAudioMedia(item);
    const isGenericFile = !isImage && !isVideo && !isAudio;

    let source: { uri: string } | null = null;
    if (isVideo) {
      source = { uri: mediaPosterUrl(apiBase, item.id) };
    } else if (isAudio || isImage) {
      source = { uri: mediaImageUrl(apiBase, item) };
    }

    const moderated = item.post?.moderated === true;
    const showFallback = moderated || isGenericFile || !source;
    const kind = item.post?.isGust ? "gust" : "post";
    let fallbackLabel = "profile media";
    if (isAudio) {
      fallbackLabel = "post for audio";
    }
    const label = moderated
      ? `Open moderated ${kind}`
      : (item.altText ?? `Open ${fallbackLabel}`);
    let fallbackText = item.mimeType ?? "File";
    if (moderated) {
      fallbackText = item.post?.isGust ? "Moderated gust" : "Moderated post";
    }

    return (
      <View style={styles.mediaTileWrap}>
        <Pressable
          accessibilityLabel={label}
          accessibilityRole="link"
          ref={tileRef}
          delayLongPress={350}
          onPressIn={() => {
            holdOpened.current = false;
          }}
          onLongPress={() => {
            if (
              !item.post ||
              item.post.explicitContent ||
              item.post.moderated ||
              isAudio ||
              isGenericFile
            ) {
              return;
            }
            holdOpened.current = true;
            const postId = item.post.id;
            tileRef.current?.measureInWindow((x, y, width, height) => {
              void (async () => {
                try {
                  const detail = await fetchPostDetail(postId, {
                    apiBase,
                    cookie: await authClient.getCookie(),
                  });
                  useMediaPreviewStore.getState().open({
                    bounds: { height, width, x, y },
                    media: item,
                    post: detail.post,
                  });
                } catch {
                  toast({
                    description: "Try opening the post.",
                    title: "Couldn't load media preview",
                  });
                }
              })();
            });
          }}
          onPress={() => {
            if (!holdOpened.current) {
              onOpen(item);
            }
          }}
          style={[
            styles.mediaTile,
            {
              aspectRatio,
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
            },
          ]}
        >
          {item.post?.explicitContent && !moderated ? (
            <ConcealedMediaCover
              accessibilityLabel="Blurred explicit media preview"
              apiBase={apiBase}
              media={item}
            />
          ) : (
            renderMediaContent({
              fallbackText,
              isAudio,
              isGenericFile,
              moderated,
              showFallback,
              source,
              theme,
            })
          )}

          {isVideo && !moderated ? (
            <View style={styles.mediaVideoBadge}>
              <LinearGradient
                colors={["#ff9500", "#e65500"]}
                end={{ x: 0.5, y: 1 }}
                start={{ x: 0.5, y: 0 }}
                style={styles.mediaBadgeGradient}
              >
                <Play
                  color="#ffffff"
                  fill="#ffffff"
                  size={11}
                  style={styles.playIconOffset}
                />
              </LinearGradient>
            </View>
          ) : null}
        </Pressable>

        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`View ${item.post?.isGust ? "gust" : "post"}`}
          onPress={() => {
            if (item.post?.isGust) {
              onOpen(item);
            } else if (item.post) {
              router.push({
                params: { postId: item.post.id },
                pathname: "/posts/[postId]",
              });
            }
          }}
        >
          <Text
            numberOfLines={1}
            style={[styles.mediaFooterLink, { color: theme.dividerText }]}
          >
            View {item.post?.isGust ? "gust" : "post"}
          </Text>
        </Pressable>
      </View>
    );
  }
);
MediaTile.displayName = "MediaTile";

// Web's profile Eddies tab features a 2-column layout (avatar left, content right),
// relative timestamp, highlighted reply recipient, inline attachments, embeds,
// aura rating pill, and a tactile reply button. Memoized for list scroll.
const ReplyRow = memo(
  ({
    item,
    onDeleted,
    onOpenPost,
    viewerId,
  }: {
    item: ProfileReply;
    onDeleted: () => void;
    onOpenPost: (post: FeedPost) => void;
    viewerId: string | null;
  }) => {
    const { theme } = useAppTheme();
    const author = item.user;
    const displayName = author?.displayName || author?.username || "Unknown";
    const repliedToUsername =
      item.parent?.user?.username ?? item.post?.user?.username ?? "someone";
    const { embeds } = useLinkPreviews(item.content);
    const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const ownEddie = Boolean(viewerId) && author?.id === viewerId;

    const replyAura =
      item.votes?.reduce((acc, vote) => acc + (vote.value ?? 0), 0) ?? 0;
    const flame = getAuraFlameStyle(replyAura);

    const confirmDelete = async () => {
      setDeleting(true);
      const ok = await deleteEddie(item.id)
        .then(() => true)
        .catch(() => false);
      setDeleting(false);
      if (ok) {
        setDeleteOpen(false);
        onDeleted();
        return;
      }
      toast({
        description: "We couldn't delete that. Try again in a moment.",
        title: "Delete failed",
      });
    };

    const mediaAndEmbeds = (
      <>
        {item.attachments.length > 0 ? (
          <View style={styles.replyAttachments}>
            {item.attachments.map((attachment) => (
              <Image
                contentFit="cover"
                key={attachment.id}
                source={{ uri: mediaImageUrl(getApiBaseUrl(), attachment) }}
                style={styles.replyAttachment}
              />
            ))}
          </View>
        ) : null}

        {embeds.length > 0 ? (
          <View style={styles.replyEmbeds}>
            <PostLinkEmbeds apiBase={getApiBaseUrl()} embeds={embeds} />
          </View>
        ) : null}
      </>
    );

    return (
      <View style={[styles.replyRow, { borderBottomColor: theme.cardBorder }]}>
        {/* Left: author avatar */}
        <Pressable
          accessibilityLabel={`View @${author?.username ?? "user"}'s profile`}
          onPress={() => onOpenPost(item.post)}
          style={styles.replyAvatarCol}
        >
          <UserAvatar
            radius={12}
            seed={author?.username ?? author?.id}
            size={38}
            url={author?.avatarUrl ?? null}
            userId={author?.id}
            username={author?.username}
          />
        </Pressable>
        {/* Right: header, context, body, embeds, and actions */}
        <View style={styles.replyMainCol}>
          <View style={styles.replyHeaderLine}>
            <Text
              numberOfLines={1}
              style={[styles.replyName, { color: theme.inputText }]}
            >
              {displayName}
            </Text>
            {author ? (
              <UserBadge badge={author.badge} badges={author.badges} />
            ) : null}
            {author?.username ? (
              <Text
                numberOfLines={1}
                style={[styles.replyHandle, { color: theme.dividerText }]}
              >
                @{author.username}
              </Text>
            ) : null}
            <Text style={[styles.replyDot, { color: theme.dividerText }]}>
              ·
            </Text>
            <Text style={[styles.replyDate, { color: theme.dividerText }]}>
              {formatRelativeDate(item.createdAt)}
            </Text>
            {ownEddie ? (
              <View style={styles.replyMenuButtonWrap}>
                <MoreButton onPress={(anchor) => setMenuAnchor(anchor)} />
              </View>
            ) : null}
          </View>
          <Text style={[styles.replyContext, { color: theme.dividerText }]}>
            Replying to{" "}
            <Text style={{ color: "#f97316" }}>@{repliedToUsername}</Text>
          </Text>
          <Pressable
            accessibilityLabel={`Open post for eddie by ${displayName}`}
            onPress={() => onOpenPost(item.post)}
            style={styles.replyBodyPressable}
          >
            {item.content ? (
              <BioContent
                apiBase={getApiBaseUrl()}
                bio={item.content}
                textSize={{ fontSize: 14, lineHeight: 20 }}
              />
            ) : null}

            {item.post.explicitContent &&
            (item.attachments.length > 0 || embeds.length > 0) ? (
              <ExplicitGate
                apiBase={getApiBaseUrl()}
                attachments={item.attachments}
                revealKey={item.post.id}
              >
                {mediaAndEmbeds}
              </ExplicitGate>
            ) : (
              mediaAndEmbeds
            )}
          </Pressable>
          {/* Actions: Aura indicator and Reply button */}
          <View style={styles.replyActionsRow}>
            <View style={styles.replyAuraPill}>
              <Flame
                color={flame.color}
                fill={flame.filled ? flame.color : "none"}
                size={12}
              />
              <Text
                style={[styles.replyAuraText, { color: theme.dividerText }]}
              >
                {formatNumber(replyAura)}
              </Text>
            </View>
            <Pressable
              accessibilityLabel="Reply to eddie"
              accessibilityRole="button"
              onPress={() => onOpenPost(item.post)}
              style={[
                styles.replyActionButton,
                {
                  backgroundColor: theme.containerBg,
                  borderColor: theme.cardBorder,
                },
              ]}
            >
              <CornerDownRight color={theme.dividerText} size={13} />
              <Text
                style={[styles.replyActionText, { color: theme.dividerText }]}
              >
                Reply
              </Text>
            </Pressable>
          </View>
        </View>
        {ownEddie ? (
          <>
            <MoreMenu
              anchor={menuAnchor}
              entries={
                menuAnchor
                  ? [
                      {
                        action: { type: "delete" },
                        destructive: true,
                        icon: Trash2,
                        label: "Delete",
                      },
                    ]
                  : []
              }
              onAction={(action) => {
                setMenuAnchor(null);
                if (action.type === "delete") {
                  setDeleteOpen(true);
                }
              }}
              onClose={() => setMenuAnchor(null)}
            />
            <DeleteEddieDialog
              deleting={deleting}
              onCancel={() => setDeleteOpen(false)}
              onConfirm={() => {
                void confirmDelete();
              }}
              open={deleteOpen}
            />
          </>
        ) : null}
      </View>
    );
  }
);
ReplyRow.displayName = "ReplyRow";

export function ProfileFeed({
  external,
  feed,
  header,
  isOwnProfile = false,
  locked = false,
  onSwipeNavigate,
  refreshProfile,
  stickyTabs,
  onTabsPinChange,
  stickyTop,
  tab,
  tabsRestingY,
  topInset,
  viewerId,
}: {
  // Bluesky activity for this profile, merged into Amplified and Eddies the
  // way web's UserAmplifiedFeed and UserRepliesFeed do. Ignored on other tabs.
  external?: ExternalProfileActivity;
  feed: ProfileFeedView;
  header: React.ReactElement;
  isOwnProfile?: boolean;
  locked?: boolean;
  onSwipeNavigate?: (direction: -1 | 1) => void;
  // Fires when the tab strip pins or unpins, so the screen can stand the back
  // button down while the strip is pinned.
  onTabsPinChange?: (pinned: boolean) => void;
  // Refetches the header's profile record on pull, so the counts and follow
  // state in the banner come back fresh alongside the tab's rows.
  refreshProfile: () => unknown;
  // The tab strip, rendered again as a pinned bar once the profile header has
  // scrolled past. It is the same element the header already contains, so the
  // two never disagree about which tab is active.
  stickyTabs?: React.ReactElement;
  tab: ProfileViewTab;
  // The in-flow tab strip's scroll offset, measured by the screen. null until
  // the first layout pass, which simply means "do not pin yet".
  tabsRestingY: number | null;
  // The y the pinned strip is drawn at, measured by the screen as the bottom
  // edge of its fixed back/settings bar. Passed in rather than derived here so
  // the strip and the bar it has to clear can never disagree.
  stickyTop: number;
  // Safe-area top inset, so the pull loader can drop below the status bar and
  // the camera cutout instead of hiding behind them.
  topInset: number;
  viewerId: string | null;
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const activityExternal =
    (tab === "amplified" || tab === "eddies") && external ? external : null;

  const gustsGrid = tab === "gusts";
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);

  // Tab changes used to run a slide-and-fade on this whole viewport and force a
  // FlatList remount by keying it on the column count. Both were wrong here:
  // the profile header is the list's ListHeaderComponent, so animating the
  // viewport slid and dimmed the header, and the remount threw it away and
  // rebuilt it (banner, avatar, bio) on every 1-column <-> 2-column switch.
  // Switching tabs now only swaps the rows; the header stays mounted and
  // still, and the tab area shows its own spinner while the tab loads.
  const listRef = useRef<FlashListRef<ProfileFeedRow>>(null);
  const previousTabRef = useRef(tab);

  useEffect(() => {
    if (previousTabRef.current === tab) {
      return;
    }
    previousTabRef.current = tab;
    // The keyed remount this replaced used to reset the scroll position as a side
    // effect. Without it, a tab switch would leave the incoming tab scrolled to
    // the outgoing tab's offset, so scroll back to the top (which sits just
    // under the profile header) to keep the previous behaviour.
    listRef.current?.scrollToOffset({ animated: false, offset: 0 });
  }, [tab]);

  // Pull-to-refresh, the same 3D loader the home feed uses rather than the
  // stock RefreshControl, so a refresh here reads identically to one there.
  // Both the header's profile and the active tab's page are refetched, since a
  // pull is a request to see the profile as it is now: the follower and post
  // counts in the header move as often as the rows do. The tab refresh owns
  // the spinner, since the header reload keeps its current data on screen and
  // would otherwise flash a skeleton over the whole page.
  const pull = usePullToRefresh({
    failed: feed.status === "error",
    // The chip drops onto the banner photo here rather than onto flat page
    // background, so it takes a translucent fill to stop reading as a solid
    // disc sliding over an image, and it rests below the status bar and camera
    // cutout so the text is never hidden behind them.
    offsetTop: topInset > 0 ? topInset + 10 : 12,
    onRefresh: () => {
      void feed.refresh();
      if (activityExternal) {
        void activityExternal.refresh();
      }
      refreshProfile();
    },
    refreshing: feed.refreshing,
    translucent: true,
    updatedMessage: "Profile updated",
  });

  // The list does not move on a pull. It used to carry a translateY of
  // pull.pullShift, which dragged the profile header down with it, because the
  // header is the list's ListHeaderComponent and therefore inherits any
  // translation applied to the list. That reads badly here in a way it does not
  // on the home feed: here the top of the content is a full-bleed banner photo,
  // so sliding it leaves the page background exposed above it and the banner
  // visibly detaches from the top of the screen. Two earlier attempts to keep
  // the header still inside the list (counter-translating it, and splitting the
  // motion) both read as tearing, because a list and its header cannot move
  // independently.
  //
  // So the motion is dropped rather than fought: the pull gesture stays wired,
  // and the loader still animates in and the refresh still fires, but the
  // content holds still. The header keeps scrolling away normally on swipe,
  // which is what the sticky tab bar is for.

  // Swipe navigation on the UI thread. The old PanResponder ran on the JS
  // thread and fought the vertical list for every touch, which is why slides
  // felt sticky. Gesture Handler locks direction natively and only the commit
  // hops back to JS, once per swipe. The commit reads no refs so the worklet
  // never captures a JS object (Worklets forbids touching `.current` from the
  // UI thread, even through a scheduled callback's closure).
  const commitSwipe = useCallback(
    (direction: -1 | 1): void => {
      onSwipeNavigate?.(direction);
    },
    [onSwipeNavigate]
  );
  const swipeGesture = useMemo(
    () =>
      // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a factory, not a component
      Gesture.Pan()
        .activeOffsetX([-24, 24])
        .failOffsetY([-12, 12])
        .onEnd((event) => {
          const dx = event.translationX;
          // Gesture velocity is px/sec; old thresholds were px/ms.
          const vx = event.velocityX / 1000;
          if (dx <= -48 || vx <= -0.45) {
            scheduleOnRN(commitSwipe, 1);
          } else if (dx >= 48 || vx >= 0.45) {
            scheduleOnRN(commitSwipe, -1);
          }
        }),
    [commitSwipe]
  );

  const openPost = useCallback(
    (post: FeedPost) => openPostRoute(router, post.id),
    [router]
  );

  const navigateOnce = usePostNavigation();
  const openMedia = useCallback(
    (item: ProfileMedia) => {
      if (!item.post) {
        toast({
          description: "This media is no longer attached to a post.",
          title: "Media unavailable",
        });
        return;
      }
      if (item.post.isGust) {
        router.push({ params: { id: item.post.id }, pathname: "/gusts" });
        return;
      }
      // Full id: truncated prefixes 404 when they match more than one post.
      if (isAudioMedia(item)) {
        router.push({
          params: { postId: item.post.id },
          pathname: "/posts/[postId]",
        });
        return;
      }
      const postId = item.post.id;
      navigateOnce(() =>
        router.push({
          params: { index: "0", mediaId: item.id, postId },
          pathname: "/posts/[postId]/media/[index]",
        })
      );
    },
    [router, navigateOnce]
  );

  const onMore = useCallback((post: FeedPost, anchor: MenuAnchor) => {
    setMenuPost(post);
    setMenuAnchor(anchor);
  }, []);

  const onShare = useCallback((post: FeedPost) => setSharePost(post), []);

  const entries: MoreMenuEntry[] = menuPost
    ? buildMoreEntries({
        post: menuPost,
        showCaptions: false,
        showingAlt: false,
        viewerId,
      })
    : [];

  const overflow = usePostOverflow({
    onDeleted: () => {
      feed.reload();
    },
    onHide: () => {
      toast({
        description: "This post won't appear in your feed.",
        title: "Post hidden",
      });
    },
    onModerated: () => {
      feed.reload();
    },
    onTagsSaved: () => {
      feed.reload();
    },
    viewerId,
  });

  const onAction = useCallback(
    (action: MoreAction) => {
      const target = menuPost;
      setMenuAnchor(null);
      setMenuPost(null);
      if (target) {
        overflow.onAction(action, target);
      }
    },
    [menuPost, overflow]
  );

  const openGust = useCallback(
    (post: FeedPost) => {
      router.push({ params: { id: post.id }, pathname: "/gusts" });
    },
    [router]
  );

  const twoColumns = gustsGrid || isMediaFeed(feed);
  let rowStyle: ViewStyle | undefined;
  if (gustsGrid) {
    rowStyle = styles.gustRow;
  } else if (isMediaFeed(feed)) {
    rowStyle = styles.mediaRow;
  }

  const onReplyDeleted = useCallback(() => feed.reload(), [feed]);

  const renderCell = useCallback(
    (item: ProfileFeedItem) => {
      if (item.kind === "external") {
        return <ExternalActivityCard item={item.value} />;
      }
      if (item.kind === "media") {
        return <MediaTile item={item.value} onOpen={openMedia} />;
      }
      if (item.kind === "reply") {
        return (
          <ReplyRow
            item={item.value}
            onDeleted={onReplyDeleted}
            onOpenPost={openPost}
            viewerId={viewerId}
          />
        );
      }
      if (gustsGrid && item.value.isGust) {
        return <GustGridTile onOpen={openGust} post={item.value} />;
      }
      if (tab === "amplified" && item.value.isGust) {
        return <GustRowCard onOpen={openGust} post={item.value} />;
      }
      return (
        <PostCard
          hasThreadChild={false}
          hasThreadParent={false}
          onMore={onMore}
          onOpenDetail={openPost}
          onShare={onShare}
          post={item.value}
          viewerId={viewerId ?? undefined}
        />
      );
    },
    [
      gustsGrid,
      onMore,
      onReplyDeleted,
      onShare,
      openGust,
      openMedia,
      openPost,
      tab,
      viewerId,
    ]
  );

  // Sticky tab bar. The strip normally lives inside the profile header, which is
  // the list's ListHeaderComponent, so it scrolls away with the banner. Once the
  // list has scrolled past the strip's resting offset we fade a pinned copy in
  // over the top. The offset is measured by the screen (where the markup is)
  // rather than hardcoded, because the header's length varies: the bio wraps,
  // the banner adapts to the safe-area inset, and the sign-in gate appears for
  // guests. The header is the first thing in the content container, which has no
  // top padding, so the strip's y inside the header is also its scroll offset.
  //
  // The pinned flag is stored together with the tab it was measured under, and
  // only honoured when that tab is still the active one. A tab switch (whether
  // from the strip or the swipe gesture) scrolls back to the top, which puts the
  // in-flow strip on screen again; keying on the tab means the pinned copy
  // stands down without an effect that resets it, which would otherwise be a
  // setState-in-effect and an extra render on every switch.
  const [pinState, setPinState] = useState<{
    pinned: boolean;
    tab: ProfileViewTab;
  }>({ pinned: false, tab });
  const stickyOpacity = useMemo(() => new Animated.Value(0), []);
  const tabsPinned = pinState.tab === tab && pinState.pinned;

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const nextPinned = shouldPinTabs(
        event.nativeEvent.contentOffset.y,
        tabsRestingY,
        stickyTop
      );
      setPinState((current) =>
        current.pinned === nextPinned && current.tab === tab
          ? current
          : { pinned: nextPinned, tab }
      );
    },
    [stickyTop, tab, tabsRestingY]
  );

  useEffect(() => {
    Animated.timing(stickyOpacity, {
      duration: 140,
      toValue: tabsPinned ? 1 : 0,
      useNativeDriver: true,
    }).start();
  }, [stickyOpacity, tabsPinned]);

  // Report the pin up so the screen can stand the back button down while the
  // strip is pinned. The back button lives in the screen's fixed top bar, so it
  // has no way to observe the list's scroll offset on its own.
  useEffect(() => {
    onTabsPinChange?.(tabsPinned);
  }, [onTabsPinChange, tabsPinned]);

  // A single-cell row renders the cell directly so the single-column tabs keep
  // their exact previous layout. A two-cell row supplies the row container the
  // old columnWrapperStyle used to provide, with each cell taking a column.
  // The sticky pin and the pull's iOS bounce reading both need the same scroll
  // event, so chain them rather than picking a winner.
  const handleContentScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      handleScroll(event);
      pull.onScroll(event);
    },
    [handleScroll, pull]
  );

  const handleScrollEndDrag = useCallback(() => pull.onScrollEndDrag(), [pull]);

  // Bind to the actual scroll view, since FlashList's outer view does not scroll.
  const renderScrollComponent = useCallback(
    (props: ComponentProps<typeof ScrollView>) => (
      <GestureDetector gesture={pull.nativeScrollGesture}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          {...props}
        />
      </GestureDetector>
    ),
    [pull.nativeScrollGesture]
  );

  // The row carries its own `grid` flag, because "one cell" means two different
  // things: a whole row on a single-column tab (rendered bare, which is what
  // gives those tabs their exact previous layout) and the trailing remainder of
  // a two-up grid.
  //
  // That trailing tile is padded with an empty half-width cell rather than
  // rendered alone. Both cells are flex: 1, so a lone tile in a row by itself
  // grows to the full list width - which is the bug - while a tile sharing the
  // row with an empty sibling lands on exactly the same (width - gap) / 2 a
  // paired row gives its two tiles, with no separate half-width rule to keep in
  // step with the row gap.
  const renderItem = useCallback(
    ({ item }: { item: ProfileFeedRow }) => {
      const [first, second] = item.cells;
      if (!item.grid) {
        return renderCell(first);
      }
      return (
        <View style={rowStyle}>
          <View style={styles.gridCell}>{renderCell(first)}</View>
          <View style={styles.gridCell}>
            {second ? renderCell(second) : null}
          </View>
        </View>
      );
    },
    [renderCell, rowStyle]
  );

  const renderSeparator = useCallback(() => {
    if (twoColumns || tab === "eddies") {
      return null;
    }
    return (
      <View
        style={[styles.itemSeparator, { backgroundColor: theme.cardBorder }]}
      />
    );
  }, [tab, theme.cardBorder, twoColumns]);

  const keyExtractor = useCallback((item: ProfileFeedRow) => item.key, []);

  // Amplified and Eddies interleave the native rows with Bluesky activity,
  // newest first, holding back rows until both sources have read past them.
  const nativePending = feed.status === "loading" || feed.status === "idle";
  const activity = useMemo(
    () =>
      activityExternal
        ? mergeProfileActivity({
            external: {
              boundary: activityExternal.boundary,
              hasNextPage: activityExternal.hasNextPage,
              items: activityExternal.items,
              pending: activityExternal.loading,
            },
            native: {
              boundary: feed.boundary,
              hasNextPage: feed.hasMore,
              items: feedItems(feed),
              pending: nativePending,
            },
          })
        : null,
    [activityExternal, feed, nativePending]
  );
  const items = useMemo(
    () =>
      chunkFeedRows(
        activity ? activity.items : feedItems(feed),
        twoColumns && !isMediaFeed(feed)
      ),
    [activity, feed, twoColumns]
  );
  const handleRetry = useCallback(() => feed.fetchNext(), [feed]);

  // Mirrors the early returns in web's UserAmplifiedFeed / UserRepliesFeed.
  // Amplified holds its skeleton until the Bluesky page lands too; Eddies only
  // waits on its own replies and shows the footer loader for Bluesky.
  let tabState = tabStateOf(feed);
  if (activityExternal) {
    const waiting =
      tab === "amplified"
        ? nativePending || activityExternal.loading
        : nativePending;
    if (waiting && items.length === 0) {
      tabState = "skeleton";
    } else if (
      feed.status === "error" &&
      !feed.hasData &&
      !activityExternal.hasData
    ) {
      tabState = "error";
    } else {
      tabState = "none";
    }
  }
  const activityEmpty =
    activityExternal !== null &&
    feed.status === "success" &&
    !activityExternal.loading &&
    !activityExternal.isError &&
    !activityExternal.networkError &&
    !feed.hasMore &&
    !activityExternal.hasNextPage;
  const showEmpty = activityExternal
    ? activityEmpty
    : feed.status === "success";

  const handleEndReached = () => {
    if (!activity || !activityExternal) {
      if (feed.hasMore) {
        feed.fetchNext();
      }
      return;
    }
    if (
      activity.advanceExternal &&
      !activityExternal.isFetching &&
      !activityExternal.isError
    ) {
      void activityExternal.fetchNextPage();
    }
    if (
      activity.advanceNative &&
      feed.status !== "loading-more" &&
      feed.status !== "error"
    ) {
      feed.fetchNext();
    }
  };

  const renderActivityFooter = (source: ExternalProfileActivity) => {
    if (tabState !== "none") {
      return null;
    }
    const amplified = tab === "amplified";
    return (
      <>
        {feed.status === "error" ? (
          <ProfileFeedErrorNotice
            message={
              amplified
                ? "Couldn’t load more amplified posts."
                : "Couldn’t load more replies."
            }
            onRetry={handleRetry}
          />
        ) : null}
        {source.networkError ? (
          <ProfileFeedErrorNotice
            message="Couldn’t load your content settings for Bluesky activity."
            onRetry={() => {
              void source.retryNetworkSettings();
            }}
          />
        ) : null}
        {source.isError ? (
          <ProfileExternalErrorLine
            message={
              amplified
                ? "Couldn’t load Bluesky amplifications."
                : "Couldn’t load Bluesky eddies."
            }
            onRetry={() => {
              void source.refetch();
            }}
          />
        ) : null}
        {feed.status === "loading-more" ||
        source.loading ||
        source.isFetchingNextPage ? (
          <View
            accessibilityLabel={
              amplified ? "Loading more amplified posts" : undefined
            }
            style={styles.footer}
          >
            <Spinner3D size={32} />
          </View>
        ) : null}
        {feed.status !== "error" &&
        !feed.hasMore &&
        !source.hasNextPage &&
        !source.loading &&
        !source.isError &&
        !source.networkError &&
        items.length > 0 ? (
          <FeedCaughtUp note={CAUGHT_UP_NOTES[tab]} />
        ) : null}
      </>
    );
  };

  const renderFooter = () => {
    if (activityExternal) {
      return renderActivityFooter(activityExternal);
    }
    if (feed.status === "loading-more") {
      return (
        <View style={styles.footer}>
          <Spinner3D size={32} />
        </View>
      );
    }
    if (feed.hasMore || items.length === 0) {
      return null;
    }
    const note = CAUGHT_UP_NOTES[tab] ?? "You've seen everything here.";
    return <FeedCaughtUp note={note} />;
  };

  // Pull (vertical) and swipe (horizontal) run simultaneously: direction
  // locks decide the winner natively, so a vertical pull never triggers a tab
  // switch and a horizontal swipe never starts a refresh.
  const outerGestures = useMemo(
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Simultaneous is a factory, not a component
    () => Gesture.Simultaneous(pull.gesture, swipeGesture),
    [pull.gesture, swipeGesture]
  );
  return (
    <GestureDetector gesture={outerGestures}>
      <View style={styles.rootContainer}>
        <FlashList
          showsHorizontalScrollIndicator={false}
          ItemSeparatorComponent={renderSeparator}
          ListEmptyComponent={
            showEmpty ? (
              <EmptyProfileTab isOwnProfile={isOwnProfile} tab={tab} />
            ) : undefined
          }
          ListFooterComponent={renderFooter}
          ListHeaderComponent={
            <View>
              {header}
              {locked ? null : (
                <ProfileTabState
                  onRetry={handleRetry}
                  state={tabState}
                  tab={tab}
                />
              )}
            </View>
          }
          contentContainerStyle={styles.list}
          data={items}
          keyExtractor={keyExtractor}
          masonry={isMediaFeed(feed)}
          numColumns={isMediaFeed(feed) ? 2 : 1}
          getItemType={(item) => item.cells[0].kind}
          maintainVisibleContentPosition={{ disabled: true }}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.6}
          onScroll={handleContentScroll}
          onScrollEndDrag={handleScrollEndDrag}
          ref={listRef}
          renderItem={renderItem}
          renderScrollComponent={renderScrollComponent}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
        />

        {pull.loader}

        {stickyTabs ? (
          <>
            {/* The band between the top of the screen and the pinned strip has
                to be filled too, not just the strip itself. The fixed top bar
                that holds the settings button is deliberately transparent (the
                banner sits behind it at rest), so without this the list would
                scroll visibly through that gap once the tabs pinned. It shares
                the strip's opacity, so it appears only while pinned and the
                banner is untouched before that. */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.stickyBackdrop,
                { backgroundColor: theme.containerBg, height: stickyTop },
                { opacity: stickyOpacity },
              ]}
            />
            <Animated.View
              pointerEvents={tabsPinned ? "auto" : "none"}
              style={[
                styles.stickyTabs,
                // Directly under the status bar, in the same band the screen's
                // top bar occupies rather than below it. The bar's own buttons
                // share this band: the back button has faded out by the time the
                // strip appears, and the settings button is a small circle that
                // sits above the strip by design. Pinning lower than this is what
                // left the dead space above the labels.
                { top: stickyTop },
                { opacity: stickyOpacity },
              ]}
            >
              {stickyTabs}
            </Animated.View>
          </>
        ) : null}

        <ShareSheet
          description="Share this post with your network"
          onClose={() => setSharePost(null)}
          post={sharePost}
          shareUrl={getSharePostUrl}
          title="Share post"
        />
        <MoreMenu
          anchor={menuAnchor}
          entries={entries}
          onAction={onAction}
          onClose={() => {
            setMenuAnchor(null);
            setMenuPost(null);
          }}
        />
        {overflow.dialogs}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  caughtUpContainer: {
    alignItems: "center",
    gap: 12,
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingVertical: 36,
  },
  caughtUpImage: {
    height: 96,
    width: 96,
  },
  caughtUpNote: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    textAlign: "center",
  },
  caughtUpTextWrap: {
    alignItems: "center",
    gap: 6,
  },
  caughtUpTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 16,
  },
  empty: {
    alignItems: "center",
    gap: 12,
    justifyContent: "center",
    minHeight: 260,
    paddingHorizontal: 32,
    paddingVertical: 24,
  },
  emptyCopy: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    textAlign: "center",
  },
  emptyImage: {
    height: 120,
    width: 120,
  },
  emptyTextWrap: {
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 16,
    textAlign: "center",
  },
  footer: { alignItems: "center", paddingVertical: 18 },
  gridCell: { flex: 1 },
  gustGridChip: { left: 8, position: "absolute", top: 8 },
  gustGridContent: {
    color: "rgba(255,255,255,0.92)",
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  gustGridFallback: { backgroundColor: "rgba(128,128,128,0.2)" },
  gustGridImage: { height: "100%", width: "100%" },
  gustGridMetric: { alignItems: "center", flexDirection: "row", gap: 4 },
  gustGridMetricText: {
    color: "rgba(255,255,255,0.85)",
    fontFamily: "SofiaProMed",
    fontSize: 11,
  },
  gustGridMetrics: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
  },
  gustGridScrim: {
    bottom: 0,
    left: 0,
    paddingBottom: 12,
    paddingHorizontal: 12,
    paddingTop: 28,
    position: "absolute",
    right: 0,
  },
  gustGridTile: {
    aspectRatio: 9 / 16,
    backgroundColor: "#000000",
    borderRadius: 16,
    flex: 1,
    overflow: "hidden",
    position: "relative",
  },
  gustRow: {
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  itemSeparator: {
    height: StyleSheet.hairlineWidth,
    width: "100%",
  },
  list: { paddingBottom: 28 },
  // The pull shifts the whole list down as the user drags, so the header goes
  // with it. flex: 1 keeps the list filling the screen while shifted.
  loading: {
    alignItems: "center",
    gap: 10,
    justifyContent: "center",
    minHeight: 220,
  },
  loadingText: { fontFamily: "SofiaProReg", fontSize: 14 },
  mediaAudioBadge: {
    position: "absolute",
    right: 8,
    top: 8,
    zIndex: 2,
  },
  mediaAudioContainer: {
    alignItems: "center",
    height: "100%",
    justifyContent: "center",
    padding: 12,
    position: "relative",
    width: "100%",
  },
  mediaBadgeGradient: {
    alignItems: "center",
    borderRadius: 999,
    height: 24,
    justifyContent: "center",
    width: 24,
  },
  mediaFallback: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  mediaFallbackText: {
    fontFamily: "SofiaProMed",
    fontSize: 11,
    textAlign: "center",
  },
  mediaFooterLink: {
    fontFamily: "SofiaProMed",
    fontSize: 11,
    paddingHorizontal: 2,
    paddingTop: 4,
  },
  mediaGenericContainer: {
    alignItems: "center",
    gap: 6,
    height: "100%",
    justifyContent: "center",
    padding: 12,
    width: "100%",
  },
  mediaImage: { height: "100%", width: "100%" },
  mediaRow: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 12,
  },
  mediaTile: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
    width: "100%",
  },
  mediaTileWrap: {
    flex: 1,
    marginBottom: 8,
    marginHorizontal: 4,
  },
  mediaVideoBadge: {
    position: "absolute",
    right: 8,
    top: 8,
    zIndex: 2,
  },
  playIconOffset: {
    marginLeft: 1,
  },
  replyActionButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  replyActionText: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  replyActionsRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginTop: 8,
  },
  replyAttachment: {
    borderRadius: 10,
    height: 76,
    width: 76,
  },
  replyAttachments: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 8,
  },
  replyAuraPill: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  replyAuraText: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  replyAvatarCol: {
    paddingTop: 2,
  },
  replyBodyPressable: {
    marginTop: 4,
  },
  replyContext: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    marginTop: 2,
  },
  replyDate: {
    fontFamily: "SofiaProReg",
    fontSize: 11,
  },
  replyDot: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  replyEmbeds: {
    marginTop: 8,
  },
  replyHandle: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
  },
  replyHeaderLine: {
    alignItems: "center",
    flexDirection: "row",
    gap: 5,
  },
  replyMainCol: {
    flex: 1,
    minWidth: 0,
  },
  replyMenuButtonWrap: {
    marginLeft: "auto",
  },
  replyName: {
    fontFamily: "SofiaProBold",
    fontSize: 13,
  },
  replyRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  retry: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  rootContainer: {
    flex: 1,
  },
  // Pinned copy of the tab strip. Above the list so rows scroll underneath it,
  // and filled by the strip's own background so nothing shows through the gap.
  // zIndex only, never elevation: on Android elevation would draw a drop shadow
  // along the strip's bottom border.
  stickyBackdrop: {
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
    // Just under the strip, which is zIndex 20. Never elevation: on Android that
    // would draw a drop shadow along the strip's bottom border.
    zIndex: 19,
  },
  stickyTabs: {
    left: 0,
    position: "absolute",
    right: 0,
    // top is supplied at the call site from the safe-area inset, so the strip
    // clears the fixed back/settings bar above it.
    zIndex: 20,
  },
  waveformBar: {
    backgroundColor: "#f97316",
    borderRadius: 999,
    flex: 1,
  },
  waveformContainer: {
    alignItems: "center",
    flexDirection: "row",
    gap: 2,
    height: 38,
    paddingHorizontal: 12,
    width: "100%",
  },
});
