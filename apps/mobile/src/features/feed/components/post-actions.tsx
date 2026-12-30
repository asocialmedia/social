import { replyRestriction } from "@asm/config/post-controls";
import { useRouter } from "expo-router";
// Post action bar pieces, ported from web's posts/actions cluster
// (aura-vote-button, bookmark-button) plus the presentational buttons
// (comment/respond/views/share/more). Vote and bookmark mutate optimistically
// against /api/posts/:id/votes and /bookmark with the stored session cookie,
// reconcile on success and roll back on failure, exactly like web. Guests are
// sent to login instead of firing mutations.
import {
  ArrowBigDown,
  ArrowBigUp,
  Bookmark,
  BookmarkCheck,
  BookmarkX,
  CornerDownRight,
  Eye,
  Flame,
  Heart,
  MessageSquare,
  MoreHorizontal,
  Share2,
} from "lucide-react-native";
import { useRef } from "react";
import type { ReactNode } from "react";
import type { StyleProp, TextStyle, ViewInstance } from "react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  BOOKMARK_ACTIVE_SHADOWS,
  BOOKMARK_GRADIENT,
  VOTE_DOWN_SHADOWS,
  VOTE_DOWN_SHADOWS_DARK,
  VOTE_UP_SHADOWS,
  VOTE_UP_SHADOWS_DARK,
} from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import {
  replyTargetFromPost,
  useComposerStore,
} from "@/features/composer/state/composer-store";
import { useAppTheme } from "@/theme";

import {
  formatNumber,
  getAuraFlameStyle,
} from "../../home/components/profile-utils";
import type { VoteInfo } from "../lib/feed-api";
import { FeedApiError } from "../lib/feed-api";
import type { FeedPost } from "../lib/feed-types";
import { usePostEngagement } from "../state/use-post-engagement";
import { usePostViews } from "../state/use-post-views";
import type { MenuAnchor } from "./more-menu";

export function ActionLabel({
  children,
  color,
  fontSize = 12,
  style,
}: {
  children: string;
  color?: string;
  fontSize?: number;
  style?: StyleProp<TextStyle>;
}) {
  const { theme } = useAppTheme();
  return (
    <Text
      style={[
        styles.label,
        { color: color ?? theme.dividerText, fontSize },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

interface VoteClusterProps {
  onVoteConfirmed?: (commentId: string, vote: VoteInfo) => void;
  engagement?: ReactNode;
  middleAction?: ReactNode;
  likeCount?: number | null;
  controller?: {
    aura: number;
    userVote: number;
    vote: (value: 1 | -1) => void;
  };
  aura: number;
  // Web passes this down from its post card
  // (`apps/web/src/components/posts/actions/aura-vote-button.tsx`) and names the
  // author in the amplify and mute messages.
  authorName: string;
  // When set, the vote targets a comment eddie instead of a post, sharing
  // the optimistic flow against /api/comments/:id/vote like web.
  commentId?: string;
  // Override for surfaces that sit on black (media viewer). Defaults to the
  // theme divider tone used on feed cards.
  inactiveColor?: string;
  labelColor?: string;
  onRequireLogin: () => void;
  postId: string;
  // Button diameter and glyph size. The feed card keeps web's h-7 (28); the
  // media panel uses a smaller step-up so the row stays level without the
  // vote buttons dwarfing the eddie chip.
  size?: number;
  userVote: number;
  viewerId: string | null;
}

export function VoteCluster({
  onVoteConfirmed,
  aura: initialAura,
  authorName,
  commentId,
  controller,
  inactiveColor,
  labelColor,
  likeCount,
  middleAction,
  engagement: upstreamEngagement,
  onRequireLogin,
  postId,
  size = 28,
  userVote: initialVote,
  viewerId,
}: VoteClusterProps) {
  // Web's ratios at h-7: size-4 icon (16) and text-xs (12). Keep them
  // proportional so a larger cluster scales the glyph and the aura count too.
  const glyph = Math.round(size * 0.57);
  const labelSize = Math.round(size * 0.43);
  const { isDark, theme } = useAppTheme();
  // The payload already carries the viewer's own vote, so this renders the
  // right number on first paint. The old version fired GET /votes on every
  // mount to fetch a value it already had, once per card, which is where the
  // request flood came from. `initialBookmarked` is deliberately left out: the
  // bookmark toggle owns that field, and claiming it here would reset it.
  const nativeEngagement = usePostEngagement({
    aura: initialAura,
    commentId,
    postId,
    userVote: initialVote,
    viewerId: controller ? null : viewerId,
  });
  const engagement = controller ?? nativeEngagement.engagement;
  const { vote } = nativeEngagement;

  const cast = async (value: 1 | -1) => {
    if (controller) {
      controller.vote(value);
      return;
    }
    if (!viewerId) {
      onRequireLogin();
      return;
    }
    // Web's copy names the target ("post" or "eddie") in three of the six
    // messages, so the noun is resolved here rather than baked into the strings.
    const noun = commentId ? "eddie" : "post";
    let previousVote = 0;
    try {
      previousVote = engagement.userVote;
      const info = await vote(value);
      // `null` means a newer vote superseded this one: nothing landed, so there
      // is nothing to announce.
      if (!info) {
        return;
      }
      if (commentId) {
        onVoteConfirmed?.(commentId, info);
      }
      // Same four branches as web's `onMutate`, keyed off the server's resolved
      // vote rather than the optimistic one.
      if (info.userVote === 1) {
        toast({
          description: `Amplified ${authorName}'s ${noun}, nice boost!`,
          icon: <Flame color="#ff7a00" fill="#ff7a00" />,
          title: "+1 Aura",
        });
      } else if (info.userVote === -1) {
        toast({
          description: `You muted ${authorName}'s ${noun}, we'll show you fewer like this`,
          icon: <ArrowBigDown color="#7c5cff" fill="#7c5cff" />,
          title: "Muted",
        });
      } else if (previousVote === 1) {
        toast({
          description: "You can always amplify it again later",
          icon: <Flame color="#ff7a00" fill="#ff7a00" />,
          title: "Amplification Removed",
        });
      } else if (previousVote === -1) {
        toast({
          description: "It'll show up normally again",
          icon: <ArrowBigUp color="#7c5cff" fill="#7c5cff" />,
          title: "Mute Removed",
        });
      }
    } catch (error) {
      // The hook already rolled the optimistic value back and logged why. Web
      // still says so out loud, because a vote that silently reverts reads as the
      // app ignoring the tap. A 404 means the target is gone, and web says so
      // instead of inviting a retry that can never succeed.
      if (error instanceof FeedApiError && error.status === 404) {
        toast({
          description: `This ${noun} is no longer available.`,
          variant: "destructive",
        });
        return;
      }
      toast({
        description: "That didn't go through, give it another try?",
        variant: "destructive",
      });
    }
  };

  const { aura, userVote } = engagement;
  const flame = getAuraFlameStyle(aura);
  const upActive = userVote === 1;
  const downActive = userVote === -1;
  const idleColor = inactiveColor ?? theme.dividerText;
  let countLabel = `Aura: ${aura}`;
  if (likeCount !== undefined) {
    const provider = postId.startsWith("https://") ? "Mastodon" : "Bluesky";
    countLabel =
      likeCount === null
        ? `Likes on ${provider} unavailable`
        : `Likes on ${provider}: ${likeCount}`;
  }
  return (
    <View style={styles.voteCluster}>
      <View style={styles.votePair}>
        <VoteButton
          active={upActive}
          colors={["#ff9500", "#e65500"]}
          label="Amplify"
          onPress={() => cast(1)}
          shadows={isDark ? VOTE_UP_SHADOWS_DARK : VOTE_UP_SHADOWS}
          size={size}
        >
          <ArrowBigUp
            color={upActive ? "#ffffff" : idleColor}
            fill={upActive ? "#ffffff" : "none"}
            size={glyph}
          />
        </VoteButton>
        <VoteButton
          active={downActive}
          colors={["#7c5cff", "#5a3ae0"]}
          label="Mute"
          onPress={() => cast(-1)}
          shadows={isDark ? VOTE_DOWN_SHADOWS_DARK : VOTE_DOWN_SHADOWS}
          size={size}
        >
          <ArrowBigDown
            color={downActive ? "#ffffff" : idleColor}
            fill={downActive ? "#ffffff" : "none"}
            size={glyph}
          />
        </VoteButton>
      </View>
      {middleAction}
      {upstreamEngagement ?? (
        <View
          accessible
          accessibilityLabel={countLabel}
          style={styles.voteCluster}
        >
          {likeCount === undefined ? (
            <Flame
              color={flame.color}
              fill={flame.filled ? flame.color : "none"}
              size={glyph}
            />
          ) : (
            <Heart color={idleColor} size={glyph} />
          )}
          <ActionLabel color={labelColor} fontSize={labelSize}>
            {likeCount === null ? "—" : formatNumber(likeCount ?? aura)}
          </ActionLabel>
        </View>
      )}
    </View>
  );
}

export function VoteButton({
  active,
  children,
  colors,
  label,
  onPress,
  shadows,
  size,
}: {
  active: boolean;
  children: ReactNode;
  colors: [string, string];
  label: string;
  onPress: () => void;
  shadows: string;
  size: number;
}) {
  const buttonStyle = { borderRadius: 9999, height: size, width: size };
  if (!active) {
    return (
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        hitSlop={6}
        onPress={onPress}
        style={[styles.voteBtn, buttonStyle]}
      >
        {children}
      </Pressable>
    );
  }
  // Web's `.vote-btn-up` / `.vote-btn-down` paint the gradient as the button
  // background and the box-shadow's inset layers above it. A bare
  // LinearGradient with `boxShadow` collapses that to the outer ring, because
  // RN draws an inset shadow on the view's own background and the gradient
  // covers it. Gradient3D stacks outer ring, gradient, inset lip, then content,
  // which is the web recipe exactly.
  return (
    <Gradient3D
      colors={colors}
      radius={9999}
      shadows={shadows}
      style={[styles.voteBtn, buttonStyle]}
    >
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        hitSlop={6}
        onPress={onPress}
        style={styles.votePress}
      >
        {children}
      </Pressable>
    </Gradient3D>
  );
}

interface BookmarkToggleProps {
  inactiveColor?: string;
  initialBookmarked: boolean;
  onRequireLogin: () => void;
  postId: string;
  // Web's media panel downs the bookmark at h-9 w-9 (36) to match the share
  // button beside it, while the feed card keeps h-7 (28). The default matches
  // the feed; the media screen opts up so the two right-cluster buttons agree.
  size?: number;
  viewerId: string | null;
}

export function PostActionRow({ children }: { children: ReactNode }) {
  return (
    <View className="mt-3 w-full flex-row items-center justify-between">
      {children}
    </View>
  );
}

export function BookmarkToggle({
  inactiveColor,
  initialBookmarked,
  onRequireLogin,
  postId,
  size = 28,
  viewerId,
}: BookmarkToggleProps) {
  // Same story as the vote cluster: the payload already says whether this
  // viewer bookmarked the post, so the old per-mount GET /bookmark was
  // refetching a known value on every card.
  const { engagement, toggleBookmark } = usePostEngagement({
    initialBookmarked,
    postId,
    viewerId,
  });
  const bookmarked = engagement.isBookmarkedByUser;

  const toggle = async () => {
    if (!viewerId) {
      onRequireLogin();
      return;
    }
    // Web's `onMutate` (`apps/web/src/components/posts/actions/bookmark-button.tsx`)
    // announces both directions as the tap lands, before the request, with
    // the icon matching the outcome.
    toast({
      description: bookmarked
        ? "Removed from your bookmarks"
        : "Post saved, find it anytime in your bookmarks",
      icon: bookmarked ? (
        <BookmarkX color="#fbbf24" fill="#fbbf24" />
      ) : (
        <BookmarkCheck color="#fbbf24" fill="#fbbf24" />
      ),
      title: bookmarked ? "Bookmark Removed" : "Bookmarked",
    });
    try {
      await toggleBookmark();
    } catch {
      // Rolled back and logged by the hook, but web still tells the reader: the
      // bookmark icon springs back with no explanation otherwise.
      toast({
        description: "That didn't go through, give it another try?",
        variant: "destructive",
      });
    }
  };

  return (
    <BookmarkAction
      active={bookmarked}
      inactiveColor={inactiveColor}
      onPress={toggle}
      size={size}
    />
  );
}

export function BookmarkAction({
  active,
  disabled,
  inactiveColor,
  onPress,
  size = 28,
}: {
  active: boolean;
  disabled?: boolean;
  inactiveColor?: string;
  onPress: () => void;
  size?: number;
}) {
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityLabel={active ? "Remove bookmark" : "Bookmark"}
      accessibilityRole="button"
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={[styles.iconHit, { height: size, width: size }]}
    >
      {active ? (
        // Web's active bookmark fills the button with a full-strength amber
        // gradient plus the same dual-border recipe as the vote buttons
        // (gradient background, inset lip above it, matching ring). The previous
        // port tinted only the glyph and padded it into a smaller bubble, which
        // read as a flat dot rather than the raised, gradient-filled pill web
        // shows. Gradient3D keeps that stack intact on RN.
        <Gradient3D
          colors={BOOKMARK_GRADIENT}
          radius={9999}
          shadows={BOOKMARK_ACTIVE_SHADOWS}
          style={[styles.bookmarkActive, { height: size, width: size }]}
        >
          <Bookmark
            color="#ffffff"
            fill="#ffffff"
            size={Math.round(size * 0.57)}
          />
        </Gradient3D>
      ) : (
        <Bookmark
          color={inactiveColor ?? theme.dividerText}
          fill="none"
          size={Math.round(size * 0.57)}
        />
      )}
    </Pressable>
  );
}

interface CountButtonProps {
  count: number;
  expanded?: boolean;
  icon: ReactNode;
  label: string;
  onPress?: () => void;
}

export function CountButton({
  count,
  expanded,
  icon,
  label,
  onPress,
}: CountButtonProps) {
  const body = (
    <View style={styles.countBtn}>
      {icon}
      <ActionLabel>{formatNumber(count)}</ActionLabel>
    </View>
  );
  if (!onPress) {
    return (
      <View accessibilityLabel={label} accessibilityRole="text">
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      hitSlop={6}
      onPress={(event) => {
        event.stopPropagation();
        onPress();
      }}
    >
      {body}
    </Pressable>
  );
}

export function CommentButton({
  count,
  onPress,
}: {
  count: number;
  onPress: () => void;
}) {
  const { theme } = useAppTheme();
  return (
    <CountButton
      count={count}
      icon={
        <MessageSquare
          color={theme.dividerText}
          fill={count > 0 ? theme.dividerText : "none"}
          size={16}
        />
      }
      label="Eddies"
      onPress={onPress}
    />
  );
}

// Web's RespondButton: the direct response count, and a tap that opens the
// composer as a Respond (a threaded post reply) to this post. Guests go to
// login first, like every other gated action. A nonzero count renders the
// glyph in the foreground tone with a heavier stroke, like web's
// `text-foreground stroke-[2.25px]` treatment.
export function RespondButton({
  count,
  post,
}: {
  count: number;
  post?: FeedPost;
}) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const { user } = useSessionContext();
  const openComposer = useComposerStore((state) => state.open);
  const hasResponses = count > 0;
  const restriction = post ? replyRestriction(post, user?.id) : null;
  return (
    <CountButton
      count={count}
      icon={
        <CornerDownRight
          color={hasResponses ? theme.inputText : theme.dividerText}
          size={16}
          strokeWidth={hasResponses ? 2.25 : 2}
        />
      }
      label={restriction ?? "Respond to this post"}
      onPress={
        post
          ? () => {
              if (!user) {
                router.push("/(auth)/login");
                return;
              }
              if (restriction) {
                toast({ description: restriction });
                return;
              }
              openComposer("post", replyTargetFromPost(post));
            }
          : undefined
      }
    />
  );
}

// Standalone aura header count, ported from web's posts/actions/aura-count.tsx
// (text-lg semibold flame + count). Web pairs it with a hover tooltip reading
// "Aura"; touch has no hover, so the count carries an accessibility label
// instead. Web itself leaves this component unmounted (no callers in
// apps/web/src), so this ships for the same future header use.
export function AuraCount({ aura }: { aura: number }) {
  const { theme } = useAppTheme();
  const flame = getAuraFlameStyle(aura);
  return (
    <View
      accessibilityLabel={`Aura: ${aura}`}
      accessibilityRole="text"
      style={styles.auraCount}
    >
      <Flame
        color={flame.color}
        fill={flame.filled ? flame.color : "none"}
        size={20}
      />
      <Text style={[styles.auraCountText, { color: theme.inputText }]}>
        {aura}
      </Text>
    </View>
  );
}

export function ViewsBadge({
  count,
  postId,
}: {
  count: number;
  postId: string;
}) {
  const views = usePostViews(postId, count);
  return <ViewCount count={views} />;
}

export function ViewCount({
  count,
  label = "Views",
}: {
  count: number;
  label?: string;
}) {
  const { theme } = useAppTheme();
  return (
    <View accessibilityLabel={`${label}: ${count}`} accessibilityRole="text">
      <View style={styles.countBtn}>
        <Eye color={theme.dividerText} size={16} />
        <ActionLabel>{formatNumber(count)}</ActionLabel>
      </View>
    </View>
  );
}

export function ShareButton({
  label = "Share",
  onPress,
}: {
  label?: string;
  onPress: () => void;
}) {
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      hitSlop={6}
      onPress={onPress}
      style={styles.iconHit}
    >
      <Share2 color={theme.dividerText} size={16} />
    </Pressable>
  );
}

// Web's `...` trigger: a 28px round pill-3d-hover button in muted
// foreground that nudges down while pressed. It reports its own window rect
// so the dropdown can anchor under it. The media-page variant is web's dark
// 3D chip (same look as the mobile viewer's control buttons): a 40px dark
// gradient circle with a white glyph, used on dark media surfaces.
export function MoreButton({
  onPress,
  variant = "default",
}: {
  onPress: (anchor: MenuAnchor) => void;
  variant?: "default" | "media-page";
}) {
  const { isDark, theme } = useAppTheme();
  const triggerRef = useRef<ViewInstance>(null);
  const pressedTone = isDark ? TRIGGER_PRESSED_DARK : TRIGGER_PRESSED_LIGHT;
  if (variant === "media-page") {
    return (
      <Pressable
        accessibilityLabel="Post options"
        accessibilityRole="button"
        hitSlop={6}
        onPress={() => {
          triggerRef.current?.measureInWindow((x, y, width, height) => {
            onPress({ height, width, x, y });
          });
        }}
        ref={triggerRef}
        style={styles.iconHitMedia}
      >
        {({ pressed }) => (
          <Gradient3D
            colors={MEDIA_PAGE_GRADIENT}
            radius={9999}
            shadows={MEDIA_PAGE_SHADOWS}
            style={[styles.mediaTrigger, pressed && styles.moreTriggerPressed]}
          >
            <MoreHorizontal color="#ffffff" size={16} />
          </Gradient3D>
        )}
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityLabel="Post options"
      accessibilityRole="button"
      hitSlop={6}
      onPress={() => {
        triggerRef.current?.measureInWindow((x, y, width, height) => {
          onPress({ height, width, x, y });
        });
      }}
      ref={triggerRef}
      style={styles.iconHit}
    >
      {({ pressed }) => (
        <View
          style={[styles.moreTrigger, pressed && styles.moreTriggerPressed]}
        >
          {/* Mounted fresh on press: a shadow added to an existing view
              ignores its radius on Android and draws square. */}
          {pressed ? (
            <Gradient3D
              colors={pressedTone.gradient}
              shadows={pressedTone.shadows}
              style={styles.moreTriggerFill}
            />
          ) : null}
          <MoreHorizontal
            color={pressed ? pressedTone.color : theme.dividerText}
            size={16}
          />
        </View>
      )}
    </Pressable>
  );
}

// `.pill-3d-hover:hover`, light + dark.
const TRIGGER_PRESSED_LIGHT = {
  color: "#1c1f26",
  gradient: ["#e4e7ec", "#c6ccd5"],
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.7), inset 0 1.5px 2px rgba(255, 255, 255, 0.9), 0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 1px rgba(0, 0, 0, 0.05), 0 2px 4px rgba(0, 0, 0, 0.06)",
} as const;
const TRIGGER_PRESSED_DARK = {
  color: "#ffffff",
  gradient: ["#8f96a3", "#5c6370"],
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(45, 50, 60, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.12)",
} as const;

// Web's media-page trigger: dark gradient chip with its own shadow stack,
// taken from PostMoreButton's media-page branch. Same in both themes: the
// media surface it sits on is always dark.
const MEDIA_PAGE_GRADIENT = ["#3a3f4a", "#23262e"] as const;
const MEDIA_PAGE_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.15), inset 0 1px 2px rgba(255, 255, 255, 0.18), 0 2px 6px rgba(0, 0, 0, 0.35)";

const styles = StyleSheet.create({
  auraCount: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    marginBottom: 8,
  },
  auraCountText: {
    fontFamily: "SofiaProBold",
    fontSize: 18,
    fontWeight: "normal",
    lineHeight: 22,
  },
  bookmarkActive: {
    alignItems: "center",
    justifyContent: "center",
  },
  countBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    height: 28,
    paddingHorizontal: 4,
  },
  iconHit: {
    alignItems: "center",
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  iconHitMedia: {
    alignItems: "center",
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  label: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontWeight: "normal",
  },
  mediaTrigger: {
    alignItems: "center",
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  moreTrigger: {
    alignItems: "center",
    borderRadius: 9999,
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  moreTriggerFill: {
    borderRadius: 9999,
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  moreTriggerPressed: {
    transform: [{ translateY: 1 }],
  },
  voteBtn: {
    alignItems: "center",
    borderRadius: 9999,
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  voteCluster: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  votePair: {
    alignItems: "center",
    flexDirection: "row",
    gap: 2,
  },
  votePress: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
  },
});
