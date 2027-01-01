import type { EngagementEvent } from "@asm/media";
import { watchMastodonClip } from "@asm/protocols/discovery";
import { GUST_SPEED_BOOST } from "@asm/ui/lib/gust-speed";
import { useEvent, useEventListener } from "expo";
// One full-screen gust, a 1:1 port of web's gust-card.tsx at phone size:
// the video (object-contain on black, looping, poster until the first
// frame), the tap target (single tap toggles playback after 280ms, a double
// tap amplifies with a flame burst), the bottom scrim and info block
// (AI badge, author row with Follow, clamped caption with More, meta chips,
// alt text, views), the right rail (amplify + aura, mute author, eddies,
// share, bookmark, more, sound), the seek line, the live caption, the
// buffering spinner, the explicit gate and the transcript drawer.
//
// Playback follows the pager: only the active card plays, a card leaving
// the window pauses and rewinds, the app going to background pauses and
// coming back resumes only if it was playing. Only active +- 1 mounts a
// player at all (the source is null otherwise).
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import {
  ArrowBigDown,
  ArrowBigUp,
  Bookmark,
  Eye,
  Flame,
  MessageSquare,
  MoreHorizontal,
  Share2,
  Volume2,
  VolumeX,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ViewInstance, GestureResponderEvent } from "react-native";
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import type { GestureType } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { authClient } from "@/features/auth/lib/auth-client";
import { subscribeEddieCreated } from "@/features/eddies/lib/eddie-events";
import { AiGeneratedBadge } from "@/features/feed/components/ai-generated-badge";
import { ExternalLikeAction } from "@/features/feed/components/external-like-action";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import type { MenuAnchor } from "@/features/feed/components/more-menu";
import {
  isExplicitRevealed,
  markExplicitRevealed,
} from "@/features/feed/components/post-media";
import { externalRequest } from "@/features/feed/lib/external-interactions";
import { fetchCaptionsVtt } from "@/features/feed/lib/feed-api";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { extractInlineMeta } from "@/features/feed/lib/feed-types";
import { videoPosterUrl } from "@/features/feed/lib/media-url";
import {
  cuesFromTranscript,
  parseWebVttCues,
  splitTranscriptIntoTimedLines,
} from "@/features/feed/lib/transcript-cues";
import type { TranscriptCue } from "@/features/feed/lib/transcript-cues";
import { usePostViews } from "@/features/feed/state/use-post-views";
import {
  BioContent,
  MentionChip,
  TagChip,
} from "@/features/home/components/bio-content";
import {
  formatNumber,
  getAuraFlameStyle,
  resolveProfileImageUrl,
} from "@/features/home/components/profile-utils";
import { UserBadge } from "@/features/home/components/user-badge";
import { POST_PILL_GAP } from "@/features/home/lib/inline-content";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { haptic } from "@/lib/interaction/haptics";
import { logInfo, logWarn } from "@/lib/lifecycle/telemetry";
import { useOfflinePreferences } from "@/lib/offline/preferences";

import { bindGustEngagement } from "../lib/gust-observation";
import type { GustEngagement } from "../lib/gust-observation";
import { gustVideo, gustVideoUrl } from "../lib/gusts-api";
import { createPlaybackClock } from "../lib/playback-clock";
import { gustPreviewGeometry } from "../lib/preview-geometry";
import { gustRailLayout } from "../lib/rail-layout";
import {
  captionNeedsToggle,
  classifyTap,
  DOUBLE_TAP_MS,
} from "../lib/reel-gestures";
import { useGustMuteStore } from "../state/gust-mute-store";
import {
  useGustBookmark,
  useGustFollow,
  useGustVote,
} from "../state/use-gust-actions";
import { useGustMediaGestures } from "../state/use-gust-media-gestures";
import { useGustPinchZoom } from "../state/use-gust-pinch-zoom";
import { FollowButton } from "./follow-button";
import type { AuraBurstHandle } from "./gust-overlays";
import { AuraBurstLayer, GustExplicitGate, PlayPulse } from "./gust-overlays";
import {
  ClockedLiveCaption,
  ClockedSeekBar,
  ClockedTranscriptDrawer,
} from "./gust-playback-views";
import { RAIL_ICON_COLOR, RailButton } from "./rail-button";

// text-primary, hsl(22.93 92.59% 52.35%).
const PRIMARY = "#f66b15";
// Three lines of text-xs leading-relaxed (12px x 1.625).
const CAPTION_LINE = 19.5;
const CAPTION_CLAMP_HEIGHT = CAPTION_LINE * 3;
export interface GustCardProps {
  apiBase: string;
  onRecommendationEvent?: (event: EngagementEvent) => void;
  captionsOn: boolean;
  controlsBottom: number;
  dockTravel: number;
  dockVisibility: SharedValue<number>;
  eddiesOpen: boolean;
  previewProgress: SharedValue<number>;
  pageHeight: number;
  pagerGestures: readonly GestureType[];
  isActive: boolean;
  mountVideo: boolean;
  onCloseTranscript: () => void;
  onMore: (post: FeedPost, anchor: MenuAnchor) => void;
  onOpenEddies: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  post: FeedPost;
  showAlt: boolean;
  // The screen lost focus (another route on top): hold playback without
  // rewinding, so coming back resumes where it was.
  suspended: boolean;
  onToggleAlt: () => void;
  transcriptOpen: boolean;
  viewerId: string | null;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function GustCard(props: GustCardProps) {
  const { external } = props.post;
  if (external?.source !== "mastodon") {
    return <GustPlayer {...props} />;
  }
  return (
    <MastodonGust
      key={JSON.stringify([external.id, external.revision])}
      {...props}
      uri={external.id}
      revision={external.revision}
    />
  );
}
function MastodonGust({
  uri,
  revision,
  ...props
}: GustCardProps & { uri: string; revision: string }) {
  const [withdrawn, setWithdrawn] = useState(false);
  const active = props.isActive && !props.suspended && props.mountVideo;
  useEffect(() => {
    if (!active || withdrawn) {
      return;
    }
    const params = new URLSearchParams({ kind: "post", uri });
    const watch = watchMastodonClip(
      uri,
      revision,
      (signal) => externalRequest(params, { signal, cache: "no-store" }),
      () => setWithdrawn(true)
    );
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void watch.check();
      }
    });
    return () => {
      subscription.remove();
      watch.stop();
    };
  }, [active, withdrawn, uri, revision]);
  if (withdrawn) {
    return (
      <View
        style={{
          height: props.pageHeight,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: "black",
        }}
      >
        <Text style={{ color: "white" }}>This post is unavailable.</Text>
      </View>
    );
  }
  return <GustPlayer {...props} />;
}
function GustPlayer({
  apiBase,
  onRecommendationEvent,
  captionsOn,
  controlsBottom,
  dockTravel,
  dockVisibility,
  eddiesOpen,
  previewProgress,
  pageHeight,
  pagerGestures,
  isActive,
  mountVideo,
  onCloseTranscript,
  onMore,
  onOpenEddies,
  onShare,
  onToggleAlt,
  post,
  showAlt,
  suspended,
  transcriptOpen,
  viewerId,
}: GustCardProps) {
  const insets = useSafeAreaInsets();
  const rail = gustRailLayout(
    pageHeight,
    insets.top,
    controlsBottom,
    dockTravel
  );
  const window = useWindowDimensions();
  const video = gustVideo(post);
  const source =
    mountVideo && video ? gustVideoUrl(apiBase, video.id, video.hasHls) : null;
  const isMuted = useGustMuteStore((state) => state.isMuted);
  const toggleMuted = useGustMuteStore((state) => state.toggleMuted);
  const caching = useOfflinePreferences((s) => s.videos);
  const videoSource =
    source && caching && post.external?.source !== "mastodon"
      ? { uri: source, useCaching: true }
      : source;
  const player = useVideoPlayer(videoSource, (created) => {
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    created.loop = true;
    // oxlint-disable-next-line react/immutability -- configure native buffering as one object
    created.bufferOptions = {
      maxBufferBytes: 8 * 1024 * 1024,
      minBufferForPlayback: 1.5,
      preferredForwardBufferDuration: 8,
    };
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    created.muted = useGustMuteStore.getState().isMuted;
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    created.timeUpdateEventInterval = 0.25;
  });
  const { isPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const { status } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const { playbackRate } = useEvent(player, "playbackRateChange", {
    playbackRate: player.playbackRate,
  });
  const [holdingSpeed, setHoldingSpeed] = useState(false);
  // Playback position, kept off React state so a timeUpdate re-renders only
  // the seek bar, caption and transcript highlight that read it.
  // oxlint-disable-next-line react/hook-use-state -- one stable clock per card; it carries its own subscribers
  const [clock] = useState(() => createPlaybackClock());
  const [duration, setDuration] = useState(0);
  const [videoAspectRatio, setVideoAspectRatio] = useState(() =>
    video?.width && video?.height ? video.width / video.height : 9 / 16
  );
  // The source whose first frame is on screen; the poster covers until then.
  const [frameSource, setFrameSource] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(
    () => !post.explicitContent || isExplicitRevealed(post.id)
  );
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active"
  );
  const [pulse, setPulse] = useState<{
    icon: "pause" | "play";
    id: number;
  } | null>(null);
  const auraLayer = useRef<AuraBurstHandle>(null);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [eddieCount, setEddieCount] = useState(post._count?.comments ?? 0);
  const [fetchedCues, setFetchedCues] = useState<TranscriptCue[] | null>(null);
  const [cuesLoading, setCuesLoading] = useState(false);
  // A tap pause holds while the card stays active; leaving clears it.
  const userPausedRef = useRef(false);
  const wasPlayingRef = useRef(false);
  const lastTapRef = useRef<number | null>(null);
  const singleTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moreRef = useRef<ViewInstance>(null);

  const router = useRouter();
  const vote = useGustVote(post, viewerId, isActive);
  const bookmark = useGustBookmark(post, viewerId, isActive);
  const follow = useGustFollow(post, viewerId);

  const posterUri = video ? videoPosterUrl(apiBase, video) : null;
  const [failedPosterUri, setFailedPosterUri] = useState<string | null>(null);
  const hasFrame = source !== null && frameSource === source;
  const showPoster =
    !hasFrame && Boolean(posterUri) && failedPosterUri !== posterUri;

  const engagement = useRef<GustEngagement | undefined>(undefined);
  useEffect(() => {
    engagement.current = bindGustEngagement(
      engagement.current,
      viewerId,
      post,
      onRecommendationEvent
    );
  }, [viewerId, post, onRecommendationEvent]);
  useEffect(
    () => () => {
      engagement.current?.session.stop();
      engagement.current = undefined;
    },
    []
  );
  const playbackSample = useRef({
    buffering: false,
    duration: 0,
    failed: false,
    foreground: false,
    playing: false,
    position: 0,
    video: true,
    visible: false,
  });
  useEffect(() => {
    if (
      engagement.current?.postId !== post.id ||
      engagement.current.token !== post.networkRecommendationToken ||
      engagement.current.requestId !== post.recommendation?.requestId
    ) {
      return;
    }
    playbackSample.current = {
      ...playbackSample.current,
      buffering: status === "loading",
      duration,
      failed: status === "error",
      foreground: appActive,
      playing: isPlaying,
      visible: isActive && revealed && !suspended && Boolean(viewerId),
    };
    engagement.current?.session.sample(playbackSample.current, Date.now());
    if (!isActive || suspended || !appActive) {
      engagement.current?.session.stop(isActive === false);
    }
  }, [
    appActive,
    duration,
    post.id,
    post.networkRecommendationToken,
    post.recommendation?.requestId,
    isActive,
    isPlaying,
    revealed,
    status,
    suspended,
    viewerId,
  ]);
  useEffect(() => {
    if (
      !isActive ||
      suspended ||
      !appActive ||
      engagement.current?.postId !== post.id
    ) {
      return;
    }
    const timer = setInterval(
      () =>
        engagement.current?.session.sample(playbackSample.current, Date.now()),
      250
    );
    return () => clearInterval(timer);
  }, [appActive, isActive, suspended, post.id]);

  useEventListener(player, "timeUpdate", (payload) => {
    clock.set(payload.currentTime);
    playbackSample.current.position = payload.currentTime;
    engagement.current?.session.sample(playbackSample.current, Date.now());
  });
  useEventListener(player, "sourceLoad", (payload) => {
    const size = payload.availableVideoTracks.find(
      (track) => track.size.width > 0 && track.size.height > 0
    )?.size;
    if (size) {
      setVideoAspectRatio(size.width / size.height);
    }
    if (Number.isFinite(payload.duration) && payload.duration > 0) {
      setDuration(payload.duration);
    }
  });
  useEventListener(player, "videoTrackChange", (payload) => {
    const size = payload.videoTrack?.size;
    if (size && size.width > 0 && size.height > 0) {
      setVideoAspectRatio(size.width / size.height);
    }
  });
  useEffect(() => {
    // A disk-cached source can resolve before event subscriptions mount.
    const size = player.videoTrack?.size;
    if (size && size.width > 0 && size.height > 0) {
      // oxlint-disable-next-line react/set-state-in-effect -- synchronize a mounted native player whose cached track predates subscriptions
      setVideoAspectRatio(size.width / size.height);
    }
  }, [player]);
  useEventListener(player, "statusChange", (payload) => {
    if (payload.status === "error") {
      logWarn("gusts.playback_failed", {
        reason: payload.error?.message ?? "unknown",
      });
    }
  });

  useEffect(() => {
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    player.muted = isMuted;
  }, [isMuted, player]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      setAppActive(next === "active");
    });
    return () => subscription.remove();
  }, []);

  // Web's autoplay gate. Active + revealed + foreground plays (unless the
  // viewer paused it); anything else holds. Leaving the window rewinds.
  useEffect(() => {
    if (!source) {
      return;
    }
    if (!isActive) {
      userPausedRef.current = false;
      player.pause();
      // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
      player.currentTime = 0;
      return;
    }
    if (!appActive || suspended) {
      if (player.playing) {
        wasPlayingRef.current = true;
      }
      player.pause();
      return;
    }
    const resume = wasPlayingRef.current;
    wasPlayingRef.current = false;
    if (revealed && (!userPausedRef.current || resume)) {
      userPausedRef.current = false;
      player.play();
    }
  }, [appActive, isActive, player, revealed, source, suspended]);

  // Inactive cards drop their progress, like web's render-phase reset.
  useEffect(() => {
    if (!isActive) {
      clock.set(0);
      // oxlint-disable-next-line react/set-state-in-effect -- leaving the active slot resets the caption clamp
      setCaptionExpanded(false);
    }
  }, [clock, isActive]);

  useEffect(
    () =>
      subscribeEddieCreated(post.id, () => {
        setEddieCount((count) => count + 1);
      }),
    [post.id]
  );

  useEffect(
    () => () => {
      if (singleTapTimer.current) {
        clearTimeout(singleTapTimer.current);
      }
    },
    []
  );

  // Cues load when captions or the transcript need them, only for the
  // active card: the stored WebVTT track, else the transcript spread over
  // the clip.
  const wantsCues =
    !post.external &&
    isActive &&
    video !== undefined &&
    (captionsOn || transcriptOpen);
  useEffect(() => {
    if (!wantsCues || fetchedCues !== null || !video) {
      return;
    }
    let cancelled = false;
    // oxlint-disable-next-line react/set-state-in-effect -- the transcript drawer shows its spinner while the track loads
    setCuesLoading(true);
    void (async () => {
      try {
        const vtt = await fetchCaptionsVtt(video.id, {
          apiBase,
          cookie: await authClient.getCookie(),
        });
        if (cancelled) {
          return;
        }
        const parsed = vtt ? parseWebVttCues(vtt) : [];
        setFetchedCues(
          parsed.length > 0
            ? parsed
            : splitTranscriptIntoTimedLines(
                video.transcript ?? "",
                player.duration || null
              )
        );
      } catch (error) {
        logWarn("gusts.captions_failed", { reason: reason(error) });
        if (!cancelled) {
          setFetchedCues([]);
        }
      }
      if (!cancelled) {
        setCuesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase, fetchedCues, player, video, wantsCues]);

  // A recycled pager card showing a new gust must not keep the old one's
  // captions: the fetch above bails while fetchedCues is non-null, so a
  // stale value would win over the new video's track until remount.
  const videoId = video?.id;
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- a new video invalidates the previous track, not derivable during render
    setFetchedCues(null);
    // oxlint-disable-next-line react/set-state-in-effect -- same reset as above
    setCuesLoading(false);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- keyed reset: the body intentionally ignores the id value
  }, [videoId]);

  const transcript = video?.transcript;
  const directCues = useMemo(
    () => cuesFromTranscript(transcript),
    [transcript]
  );
  const cues =
    fetchedCues !== null && fetchedCues.length > 0 ? fetchedCues : directCues;
  const showCaption = captionsOn && isActive && source !== null;

  const togglePlay = () => {
    if (!source || !revealed) {
      return;
    }
    if (player.playing) {
      userPausedRef.current = true;
      player.pause();
      setPulse({ icon: "pause", id: Date.now() });
      return;
    }
    userPausedRef.current = false;
    player.play();
    setPulse({ icon: "play", id: Date.now() });
  };

  const handleTap = (locationX: number, locationY: number) => {
    const now = Date.now();
    if (now < suppressTapUntil.current) {
      return;
    }
    if (classifyTap(now, lastTapRef.current) === "double") {
      if (singleTapTimer.current) {
        clearTimeout(singleTapTimer.current);
        singleTapTimer.current = null;
      }
      lastTapRef.current = now;
      vote.amplify();
      auraLayer.current?.spawn(locationX, locationY);
      return;
    }
    lastTapRef.current = now;
    if (singleTapTimer.current) {
      clearTimeout(singleTapTimer.current);
    }
    singleTapTimer.current = setTimeout(() => {
      singleTapTimer.current = null;
      togglePlay();
    }, DOUBLE_TAP_MS);
  };

  const seek = (seconds: number) => {
    if (!source) {
      return;
    }
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    player.currentTime = seconds;
    clock.set(seconds);
  };

  const continueExplicit = () => {
    markExplicitRevealed(post.id);
    setRevealed(true);
    logInfo("gusts.explicit_revealed", {});
  };

  const { user } = post;
  const name = user?.displayName || user?.username || "Unknown";
  const authorNavigationPending = useRef(false);
  useEffect(() => {
    if (!suspended) {
      authorNavigationPending.current = false;
    }
  }, [suspended]);
  const openAuthorProfile = () => {
    if (post.external) {
      router.push({
        params: { actor: post.external.author.id },
        pathname: "/external-profile",
      });
      return;
    }
    if (
      !isActive ||
      suspended ||
      !user?.username ||
      authorNavigationPending.current
    ) {
      return;
    }
    authorNavigationPending.current = true;
    haptic("selection");
    router.push({
      params: { username: user.username },
      pathname: "/users/[username]",
    });
  };
  const openAuthor = (event: GestureResponderEvent) => {
    event.stopPropagation();
    openAuthorProfile();
  };
  const avatarUri = user?.avatarUrl
    ? resolveProfileImageUrl(user.avatarUrl, apiBase)
    : null;
  const content = post.content?.trim() ?? "";
  const inline = extractInlineMeta(content);
  const extraTags = (post.tags ?? []).filter(
    (tag) => !inline.tags.has(tag.name.toLowerCase())
  );
  const extraMentions = (post.mentions ?? []).filter(
    (mention) =>
      mention.user.username &&
      !inline.usernames.has(mention.user.username.toLowerCase())
  );
  const altText = (post.attachments ?? []).find(
    (media) => media?.altText
  )?.altText;
  const needsToggle = captionNeedsToggle(content);
  const flame = getAuraFlameStyle(vote.aura);
  const views = usePostViews(post.id, post.viewCount ?? 0);
  const showBuffering =
    isActive && revealed && source !== null && status === "loading";

  const preview = gustPreviewGeometry(
    window.width,
    pageHeight,
    insets.top,
    videoAspectRatio
  );

  const fullVideoWidth = Math.min(window.width, pageHeight * videoAspectRatio);
  const fullVideoHeight = fullVideoWidth / videoAspectRatio;
  const suppressTapUntil = useRef(0);
  const handleMediaGestureState = useCallback((active: boolean) => {
    suppressTapUntil.current = active ? Infinity : Date.now() + DOUBLE_TAP_MS;
    if (active) {
      lastTapRef.current = null;
      if (singleTapTimer.current) {
        clearTimeout(singleTapTimer.current);
        singleTapTimer.current = null;
      }
    }
  }, []);
  const canHoldSpeed =
    isActive &&
    appActive &&
    !suspended &&
    revealed &&
    !eddiesOpen &&
    !transcriptOpen &&
    source !== null;
  const speedBoosted = canHoldSpeed && holdingSpeed;
  // Player access stays in the mounted effect, never in a late gesture callback.
  useEffect(() => {
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    player.playbackRate = speedBoosted ? GUST_SPEED_BOOST : 1;
  }, [player, speedBoosted]);
  const zoom = useGustPinchZoom({
    enabled: isActive && !suspended && revealed && !eddiesOpen,
    mediaHeight: fullVideoHeight,
    mediaWidth: fullVideoWidth,
    onPinchStateChange: handleMediaGestureState,
    pagerGestures,
    viewportHeight: pageHeight,
    viewportWidth: window.width,
  });
  const mediaGestures = useGustMediaGestures({
    holdEnabled: canHoldSpeed && isPlaying,
    onHoldState: setHoldingSpeed,
    onInteractionState: handleMediaGestureState,
    onOpenAuthor: openAuthorProfile,
    onTap: handleTap,
    pagerGestures,
    pinch: zoom.pinch,
    profileEnabled:
      isActive &&
      !suspended &&
      revealed &&
      !eddiesOpen &&
      !transcriptOpen &&
      Boolean(user?.username),
    tapEnabled: isActive && !suspended && revealed,
    viewportWidth: window.width,
  });
  const controlsStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -dockTravel * dockVisibility.get() }],
  }));
  const videoFrame = useAnimatedStyle(() => {
    const previewFraction = eddiesOpen ? previewProgress.get() : 0;
    const scale = Math.max(
      0.001,
      1 + (preview.width / fullVideoWidth - 1) * previewFraction
    );
    return {
      borderRadius: (20 * previewFraction) / scale,
      transform: [
        {
          translateY:
            (preview.marginTop + preview.height / 2 - pageHeight / 2) *
            previewFraction,
        },
        { scale },
      ],
    };
  });

  const previewBorderStyle = useAnimatedStyle(() => {
    const fraction = eddiesOpen ? previewProgress.get() : 0;
    const scale = Math.max(
      0.001,
      1 + (preview.width / fullVideoWidth - 1) * fraction
    );
    return { borderRadius: (20 * fraction) / scale, opacity: fraction };
  });

  return (
    <GestureDetector gesture={zoom.pinch}>
      <View
        style={[styles.card, { height: pageHeight }]}
        testID={`gust-card-${post.id}`}
      >
        <Animated.View pointerEvents="none" style={[styles.fill, zoom.style]}>
          <Animated.View
            pointerEvents="none"
            style={[
              {
                height: fullVideoHeight,
                left: (window.width - fullVideoWidth) / 2,
                overflow: "hidden",
                position: "absolute",
                top: (pageHeight - fullVideoHeight) / 2,
                width: fullVideoWidth,
              },
              videoFrame,
            ]}
          >
            {source ? (
              <VideoView
                contentFit="contain"
                nativeControls={false}
                onFirstFrameRender={() => setFrameSource(source)}
                player={player}
                pointerEvents="none"
                style={styles.fill}
                surfaceType="textureView"
              />
            ) : null}
            {showPoster && posterUri ? (
              <Image
                accessibilityLabel=""
                contentFit="contain"
                cachePolicy={imageCachePolicy(posterUri)}
                onError={() => setFailedPosterUri(posterUri)}
                source={{ uri: posterUri }}
                style={[styles.fill, styles.poster]}
              />
            ) : null}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.fill,
                {
                  borderColor: "rgba(255,255,255,0.2)",
                  borderWidth: 1,
                  boxShadow:
                    "inset 0 0 0 2px rgba(0,0,0,0.55), inset 0 2px 0 2px rgba(255,255,255,0.25)",
                },
                previewBorderStyle,
              ]}
            />
          </Animated.View>
        </Animated.View>

        <GestureDetector gesture={mediaGestures}>
          <View
            accessible
            accessibilityActions={[
              { label: "Toggle playback", name: "activate" },
            ]}
            accessibilityHint="Hold while playing for 2× speed. Double tap to amplify. Pinch to zoom in or out. Swipe left to open the author's profile."
            accessibilityLabel={isPlaying ? "Pause gust" : "Play gust"}
            accessibilityRole="button"
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === "activate") {
                handleTap(window.width / 2, pageHeight / 2);
              }
            }}
            style={styles.fill}
          />
        </GestureDetector>

        {playbackRate === GUST_SPEED_BOOST ? (
          <View
            accessibilityLabel="Playing at 2× speed"
            className="absolute inset-x-0 items-center"
            pointerEvents="none"
            style={{ top: insets.top + 84 }}
            testID="gust-speed-boost"
          >
            <Text className="rounded-full border border-white/20 bg-black/70 px-4 py-2 text-sm font-semibold text-white">
              2× speed
            </Text>
          </View>
        ) : null}

        {pulse ? (
          <PlayPulse
            icon={pulse.icon}
            key={pulse.id}
            onDone={() => setPulse(null)}
          />
        ) : null}
        {showBuffering ? (
          <View pointerEvents="none" style={styles.center}>
            <Spinner3D size={48} />
          </View>
        ) : null}
        <AuraBurstLayer ref={auraLayer} />
        {revealed ? null : (
          <GustExplicitGate
            onContinue={continueExplicit}
            posterUri={posterUri}
          />
        )}

        {eddiesOpen ? null : (
          <LinearGradient
            colors={[
              "rgba(0, 0, 0, 0)",
              "rgba(0, 0, 0, 0.35)",
              "rgba(0, 0, 0, 0.85)",
            ]}
            end={{ x: 0.5, y: 1 }}
            pointerEvents="none"
            start={{ x: 0.5, y: 0 }}
            style={[
              styles.scrim,
              { height: 224 + controlsBottom + dockTravel },
            ]}
          />
        )}

        <Animated.View
          pointerEvents="box-none"
          style={[
            StyleSheet.absoluteFill,
            { bottom: controlsBottom, zIndex: 20 },
            controlsStyle,
          ]}
        >
          {showCaption && !eddiesOpen ? (
            <ClockedLiveCaption clock={clock} cues={cues} />
          ) : null}
          <View
            pointerEvents={eddiesOpen ? "none" : "box-none"}
            style={[styles.info, eddiesOpen && styles.hidden]}
          >
            {video ? <AiGeneratedBadge inline media={video} /> : null}
            <View style={styles.authorRow}>
              <Pressable
                accessibilityLabel={`Open ${name}'s profile`}
                accessibilityRole="link"
                disabled={!user?.username}
                onPress={openAuthor}
              >
                <Image
                  accessibilityLabel={`${name}'s avatar`}
                  contentFit="cover"
                  cachePolicy={imageCachePolicy(avatarUri)}
                  source={avatarUri ? { uri: avatarUri } : avatarPlaceholder}
                  style={styles.avatar}
                />
              </Pressable>
              <View style={styles.authorCopy}>
                <View style={styles.nameRow}>
                  <Pressable
                    accessibilityLabel={`Open ${name}'s profile`}
                    accessibilityRole="link"
                    disabled={!user?.username}
                    onPress={openAuthor}
                    style={styles.authorIdentity}
                  >
                    <Text numberOfLines={1} style={styles.name}>
                      {name}
                    </Text>
                    {post.external ? (
                      <ExternalSourceIcon source={post.external.source} />
                    ) : null}
                    <UserBadge
                      badge={user?.badge ?? null}
                      badges={user?.badges ?? null}
                      communityRoles={user?.communityMemberships ?? null}
                    />
                  </Pressable>
                  {follow.visible ? (
                    <FollowButton
                      following={follow.following}
                      onPress={() => follow.toggle()}
                      pending={follow.pending}
                    />
                  ) : null}
                </View>
                {user?.username ? (
                  <Pressable
                    accessibilityLabel={`Open @${user.username}'s profile`}
                    accessibilityRole="link"
                    onPress={openAuthor}
                  >
                    <Text numberOfLines={1} style={styles.handle}>
                      @{user.username}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {content ? (
              <View style={styles.captionWrap}>
                <View
                  style={
                    needsToggle && !captionExpanded ? styles.captionClamp : null
                  }
                >
                  <BioContent
                    apiBase={apiBase}
                    bio={content}
                    compactBlankLines
                    sourceProvider={post.external?.source}
                    sourceSegments={post.external?.segments}
                    textColor="rgba(255, 255, 255, 0.95)"
                    textSize={{ fontSize: 12, lineHeight: CAPTION_LINE }}
                  />
                </View>
                {needsToggle ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={6}
                    onPress={() => setCaptionExpanded((value) => !value)}
                  >
                    <Text style={styles.toggleText}>
                      {captionExpanded ? "Show less" : "More"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {extraTags.length > 0 || extraMentions.length > 0 ? (
              <View style={styles.metaRow}>
                {extraTags.map((tag) => (
                  <TagChip key={tag.id} tag={tag.name} />
                ))}
                {extraMentions.map((mention) => (
                  <MentionChip
                    avatarUrl={
                      mention.user.avatarUrl
                        ? resolveProfileImageUrl(
                            mention.user.avatarUrl,
                            apiBase
                          )
                        : null
                    }
                    key={mention.user.id}
                    username={mention.user.username ?? ""}
                  />
                ))}
              </View>
            ) : null}

            {altText ? (
              <View>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={onToggleAlt}
                >
                  <Text style={styles.toggleText}>
                    {showAlt ? "Hide alt" : "Show alt"}
                  </Text>
                </Pressable>
                {showAlt ? (
                  <View style={styles.altPanel}>
                    <Text style={styles.altText}>{altText}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {post.external ? null : (
              <View style={styles.viewsRow}>
                <Eye color="rgba(255, 255, 255, 0.85)" size={16} />
                <Text style={styles.views}>
                  {formatNumber(views)}
                  <Text style={styles.viewsLabel}> views</Text>
                </Text>
              </View>
            )}
          </View>

          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            bounces={false}
            pointerEvents={eddiesOpen ? "none" : "box-none"}
            style={[
              styles.rail,
              { bottom: rail.bottom, maxHeight: rail.maxHeight },
              eddiesOpen && styles.hidden,
            ]}
            contentContainerStyle={{ alignItems: "center", gap: rail.gap }}
          >
            <View style={styles.railItem}>
              <RailButton
                accessibilityLabel={
                  vote.userVote === 1 ? "Remove amplification" : "Amplify gust"
                }
                active={vote.userVote === 1}
                onPress={() => vote.toggleVote(1)}
                tone="orange"
              >
                <ArrowBigUp
                  color={RAIL_ICON_COLOR}
                  fill={vote.userVote === 1 ? "#ffffff" : "none"}
                  size={20}
                />
              </RailButton>
              {/* Web's GustVoteButton: an external gust carries its upstream
                like count under amplify where a native one shows its aura. */}
              {post.external ? (
                <ExternalLikeAction
                  color="white"
                  labelStyle={styles.externalLikes}
                  post={post.external}
                  size={20}
                />
              ) : (
                <View style={styles.auraRow}>
                  <Flame
                    color={flame.color}
                    fill={flame.filled ? flame.color : "none"}
                    size={20}
                  />
                  <Text style={styles.auraText}>{formatNumber(vote.aura)}</Text>
                </View>
              )}
            </View>
            <RailButton
              accessibilityLabel={
                vote.userVote === -1 ? "Remove mute" : "Mute author's gust"
              }
              active={vote.userVote === -1}
              onPress={() => vote.toggleVote(-1)}
              tone="purple"
            >
              <ArrowBigDown
                color={RAIL_ICON_COLOR}
                fill={vote.userVote === -1 ? "#ffffff" : "none"}
                size={20}
              />
            </RailButton>
            <View style={styles.railItem}>
              <RailButton
                accessibilityLabel="Open eddies"
                onPress={() => onOpenEddies(post)}
              >
                <MessageSquare
                  color={RAIL_ICON_COLOR}
                  fill={eddieCount > 0 ? RAIL_ICON_COLOR : "none"}
                  size={20}
                />
              </RailButton>
              <Text style={styles.countText}>{formatNumber(eddieCount)}</Text>
            </View>
            <RailButton
              accessibilityLabel="Share gust"
              onPress={() => onShare(post)}
            >
              <Share2 color={RAIL_ICON_COLOR} size={20} />
            </RailButton>
            <RailButton
              accessibilityLabel={
                bookmark.bookmarked ? "Remove bookmark" : "Bookmark gust"
              }
              active={bookmark.bookmarked}
              onPress={() => bookmark.toggle()}
              tone="gold"
            >
              <Bookmark
                color={RAIL_ICON_COLOR}
                fill={bookmark.bookmarked ? "#ffffff" : "none"}
                size={20}
              />
            </RailButton>
            <View collapsable={false} ref={moreRef}>
              <RailButton
                accessibilityLabel="Gust options"
                onPress={() => {
                  moreRef.current?.measureInWindow((x, y, width, height) => {
                    onMore(post, { height, width, x, y });
                  });
                }}
              >
                <MoreHorizontal color={RAIL_ICON_COLOR} size={20} />
              </RailButton>
            </View>
            <RailButton
              accessibilityLabel={isMuted ? "Unmute video" : "Mute video"}
              onPress={toggleMuted}
            >
              {isMuted ? (
                <VolumeX color={RAIL_ICON_COLOR} size={20} />
              ) : (
                <Volume2 color={RAIL_ICON_COLOR} size={20} />
              )}
            </RailButton>
          </ScrollView>

          {eddiesOpen ? null : (
            <ClockedSeekBar clock={clock} duration={duration} onSeek={seek} />
          )}
        </Animated.View>
        {!post.external && transcriptOpen && isActive ? (
          <ClockedTranscriptDrawer
            clock={clock}
            cues={cues}
            duration={duration}
            loading={cuesLoading && fetchedCues === null}
            onClose={onCloseTranscript}
            onSeek={(seconds) => {
              seek(seconds);
              userPausedRef.current = false;
              player.play();
            }}
            rawTranscript={video?.transcript}
          />
        ) : null}
      </View>
    </GestureDetector>
  );
}

const TEXT_SHADOW = {
  ...({ textShadow: "0 1px 3px rgba(0, 0, 0, 0.45)" } as Record<
    string,
    string
  >),
} as const;

const styles = StyleSheet.create({
  altPanel: {
    backgroundColor: "rgba(255, 255, 255, 0.1)",
    borderRadius: 8,
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  altText: {
    color: "rgba(255, 255, 255, 0.9)",
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
  },
  auraRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  auraText: {
    ...TEXT_SHADOW,
    color: PRIMARY,
    fontFamily: "SofiaProBold",
    fontSize: 18,
    fontVariant: ["tabular-nums"],
    fontWeight: "normal",
  },
  authorCopy: {
    flex: 1,
    minWidth: 0,
  },
  authorIdentity: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 6,
    minWidth: 0,
  },
  authorRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  avatar: {
    borderColor: "rgba(255, 255, 255, 0.6)",
    borderRadius: 12,
    borderWidth: 2,
    height: 40,
    width: 40,
  },
  captionClamp: {
    maxHeight: CAPTION_CLAMP_HEIGHT,
    overflow: "hidden",
  },
  captionWrap: {
    maxWidth: "78%",
  },
  card: {
    backgroundColor: "#000000",
    overflow: "hidden",
  },
  center: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
    zIndex: 10,
  },
  countText: {
    ...TEXT_SHADOW,
    color: "rgba(255, 255, 255, 0.9)",
    fontFamily: "SofiaProBold",
    fontSize: 11,
    fontWeight: "normal",
  },
  // Web's `text-lg font-black tabular-nums drop-shadow-md` like count.
  externalLikes: {
    ...TEXT_SHADOW,
    fontFamily: "SofiaProBold",
    fontSize: 18,
    fontVariant: ["tabular-nums"],
    fontWeight: "normal",
  },
  fill: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  handle: {
    ...TEXT_SHADOW,
    color: "rgba(255, 255, 255, 0.8)",
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
  },
  hidden: { display: "none" },
  info: {
    bottom: 0,
    gap: 12,
    left: 0,
    paddingBottom: 46,
    paddingLeft: 16,
    paddingRight: 96,
    position: "absolute",
    right: 0,
    zIndex: 20,
  },
  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: POST_PILL_GAP,
    marginTop: -2,
  },
  name: {
    ...TEXT_SHADOW,
    color: "#ffffff",
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  poster: {
    backgroundColor: "#000000",
  },
  rail: {
    position: "absolute",
    right: 12,
    zIndex: 20,
  },
  railItem: {
    alignItems: "center",
    gap: 4,
  },
  scrim: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    zIndex: 10,
  },
  toggleText: {
    color: "rgba(255, 255, 255, 0.8)",
    fontFamily: "SofiaProBold",
    fontSize: 12,
    fontWeight: "normal",
    marginTop: 2,
  },
  views: {
    ...TEXT_SHADOW,
    color: "rgba(255, 255, 255, 0.85)",
    fontFamily: "SofiaProBold",
    fontSize: 12,
    fontWeight: "normal",
  },
  viewsLabel: {
    color: "rgba(255, 255, 255, 0.6)",
  },
  viewsRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
});
