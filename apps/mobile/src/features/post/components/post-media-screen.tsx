import { replyRestriction } from "@asm/config/post-controls";
// Fullscreen post media screen: native 1:1 of web MediaViewer's MOBILE
// layout in standalone page mode (media-page.tsx -> MediaViewer standalone).
//
// Same composed phone screen: fullscreen media with prev/next + counter,
// close top-left, share top-right (v1 standby for the PostMoreButton
// media-page variant until MoreMenu's migration settles - see detail
// screen header), tap-blank toggles all chrome, and the stacked bottom
// panel (user, text, AI/ALT badges, eddies + aura + share + bookmark
// actions, video control row). Swipe pages between attachments; the URL
// index stays shareable via replace (no remount, like web onNavigate).
import { useMastodonPhotoRetry } from "@asm/ui/hooks/use-mastodon-photo-retry";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { Href } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import type { VideoView as VideoViewType } from "expo-video";
import {
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  Pause,
  Play,
  Speech,
  Subtitles,
  Volume2,
  VolumeX,
  X,
  Share2,
  Download,
  Maximize,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ViewStyle } from "react-native";
import {
  FlatList,
  Share,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import errorImage from "@/assets/images/error.png";
import notFoundImage from "@/assets/images/notfound.png";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ALT_BADGE_GRADIENT,
  ALT_BADGE_SHADOWS,
  DARK_CHIP_GRADIENT,
  ORANGE_BUTTON_SHADOWS as ACCENT_CHIP_SHADOWS,
  ORANGE_GRADIENT,
} from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { AiGeneratedBadge } from "@/features/feed/components/ai-generated-badge";
import {
  ExternalBookmarkAction,
  ExternalVoteAction,
} from "@/features/feed/components/external-post-actions";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import {
  BookmarkToggle,
  VoteCluster,
} from "@/features/feed/components/post-actions";
import {
  AudioRow,
  ExplicitGate,
  ModeratedNotice,
} from "@/features/feed/components/post-media";
import { ShareSheet } from "@/features/feed/components/share-sheet";
import { fetchCaptionsVtt } from "@/features/feed/lib/feed-api";
import type { FeedMedia, FeedPost } from "@/features/feed/lib/feed-types";
import {
  getUserVote,
  isBookmarkedByUser,
} from "@/features/feed/lib/feed-types";
import {
  isAudioMedia,
  isVideoMedia,
  isGifMedia,
  mediaGridImageUrl,
  mediaImageUrl,
  mediaPosterUrl,
  mediaVideoSource,
} from "@/features/feed/lib/media-url";
import { saveMedia } from "@/features/feed/lib/save-media";
import {
  cuesFromTranscript,
  findActiveCue,
  parseWebVttCues,
  splitTranscriptIntoTimedLines,
} from "@/features/feed/lib/transcript-cues";
import type { TranscriptCue } from "@/features/feed/lib/transcript-cues";
import {
  clampSeekTarget,
  DOUBLE_TAP_SEEK_SECONDS,
  doubleTapDirection,
  nextPlaybackSpeed,
} from "@/features/feed/lib/video-speeds";
import { findCachedFeedPost } from "@/features/feed/state/feed-store";
import {
  hydrateVideoCaptions,
  useVideoCaptionsStore,
} from "@/features/feed/state/video-captions-store";
import { useVideoMuteStore } from "@/features/feed/state/video-mute-store";
import { GustEddiesSheet } from "@/features/gusts/components/gust-eddies-sheet";
import { TranscriptDrawer } from "@/features/gusts/components/transcript-drawer";
import { BioContent } from "@/features/home/components/bio-content";
import { resolveProfileImageUrl } from "@/features/home/components/profile-utils";
import { UserBadge } from "@/features/home/components/user-badge";
import { externalShareUrl } from "@/features/network/lib/network-paths";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useConnectivity } from "@/lib/network/connectivity";
import { useAppTheme } from "@/theme";

import { fetchPostDetail } from "../lib/post-api";
import { postDetailCache, postDetailKey } from "../lib/post-cache";
import { resolvePostMediaIndex } from "../lib/post-path";
import { MediaRouteSkeleton } from "./media-route-skeleton";

// Every chrome surface below is web's dark slate `MOBILE_CHIP_3D`, imported from
// recipes.ts so the media viewer, the feed video pills and web's viewer stay the
// same recipe.
//
// They ride a Gradient3D rather than a View wrapping a LinearGradient: React
// Native paints inset shadows on the view's own background, so a gradient child
// covering the surface hides the bright inner lip and the dual border collapses
// to a single ring.
//
// Web's chip lip is only rgba(255,255,255,0.15), and this screen's media stage
// is pure black - the worst possible ground for a 15% white edge, which leaves
// the controls reading flat. The viewer's own chrome therefore keeps web's
// colours and geometry but lifts the lip and adds a faint outer ring. Scoped to
// this file on purpose: every other surface keeps web's exact value.
const VIEWER_CHIP_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.28), inset 0 1px 2px rgba(255, 255, 255, 0.3), 0 0 0 1px rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.45)";

// Bottom action row sizing. Web's panel mixes h-11 (44 eddie) with h-7 (28
// vote) and h-9 (36 share/bookmark), which reads mismatched on a phone. The
// last pass forced everything to 36, which flipped the problem: the bare vote
// buttons (36 + 21px glyphs in divider grey) dwarfed the eddie chip. Split
// the difference: the eddie pill keeps a 36px height with an 18px glyph so it
// stays the primary target, while the bare icon buttons drop to 32px visual
// (44px touch via hitSlop) with matching 18px glyphs in white. Same glyph,
// same white, level baseline.
const MEDIA_EDDIE_HEIGHT = 36;
const MEDIA_ICON_SIZE = 32;
const MEDIA_ACTION_GLYPH = 18;

// Web marks the live captions/transcript toggles with `border-orange-500/60`,
// which on native is the chip's outer ring.
const VIEWER_CHIP_ACTIVE_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.28), inset 0 1px 2px rgba(255, 255, 255, 0.3), 0 0 0 1px rgba(249, 115, 22, 0.6), 0 2px 6px rgba(0, 0, 0, 0.45)";

function formatPlaybackTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "0:00";
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function AltBadge({ text }: { text: string }) {
  const repost = text.startsWith("originally from @");
  return (
    <Gradient3D
      colors={ALT_BADGE_GRADIENT}
      radius={9999}
      shadows={ALT_BADGE_SHADOWS}
      style={styles.altBadge}
    >
      <Text style={styles.altKind}>{repost ? "REPOST" : "ALT"}</Text>
      <Text style={styles.altText}>{text}</Text>
    </Gradient3D>
  );
}

function ChipButton({
  active = false,
  children,
  label,
  onPress,
  style,
}: {
  active?: boolean;
  children: React.ReactNode;
  label: string;
  onPress: () => void;
  style?: ViewStyle;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      hitSlop={6}
      onPress={onPress}
      style={style}
    >
      <Gradient3D
        colors={DARK_CHIP_GRADIENT}
        radius={9999}
        shadows={active ? VIEWER_CHIP_ACTIVE_SHADOWS : VIEWER_CHIP_SHADOWS}
        style={styles.chip}
      >
        {children}
      </Gradient3D>
    </Pressable>
  );
}

// Playback handle for the panel's video control row. The surface owns the
// expo-video player; the bottom panel drives it through this handle, exactly
// like web's bottom panel driving the video element.
export interface VideoHandle {
  cycleSpeed: () => void;
  enterFullscreen: () => void;
  // The transcript drawer seeks by cue start time, like web's onSeek.
  seek: (seconds: number) => void;
  // Double-tap zones seek ±10s without disturbing play state, like web's
  // half-screen double-click zones. Clamped into the duration.
  seekBy: (deltaSeconds: number) => void;
  toggleMute: () => void;
  togglePlay: () => void;
}

export interface VideoSnapshot {
  currentTime: number;
  duration: number;
  playing: boolean;
  rate: number;
}

// Fullscreen video surface: the expo-video picture plus the timed caption
// overlay. Playback chrome lives in the bottom panel (VideoControlsRow),
// mirroring web's mobile panel where the control rows sit below the actions.
// Captions default on like web's video-captions-store.
function VideoSurface({
  active,
  apiBase,
  captionsEnabled,
  media,
  onCues,
  onSnapshot,
  registerHandle,
}: {
  active: boolean;
  apiBase: string;
  captionsEnabled: boolean;
  media: FeedMedia;
  // The resolved cue list (VTT when the media has one, otherwise the stored
  // transcript) is lifted so the transcript sheet reads the same source the
  // caption overlay does. Keyed by media id because every surface stays mounted.
  onCues: (mediaId: string, cues: TranscriptCue[]) => void;
  onSnapshot: (snapshot: VideoSnapshot) => void;
  registerHandle: (mediaId: string, handle: VideoHandle | null) => void;
}) {
  const isMuted = useVideoMuteStore((state) => state.isMuted);
  const setMuted = useVideoMuteStore((state) => state.setMuted);
  const viewRef = useRef<VideoViewType>(null);
  const player = useVideoPlayer(mediaVideoSource(apiBase, media), (created) => {
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    created.muted = useVideoMuteStore.getState().isMuted;
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    created.timeUpdateEventInterval = 0.25;
  });
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(() => player.duration);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [buffering, setBuffering] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fetchedCues, setFetchedCues] = useState<TranscriptCue[]>([]);

  useEffect(() => {
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API
    player.muted = isMuted;
  }, [isMuted, player]);

  // The panel row mirrors this snapshot (play state, clock, speed).
  useEffect(() => {
    onSnapshot({ currentTime, duration, playing, rate });
  }, [currentTime, duration, onSnapshot, playing, rate]);

  // Paging away pauses, like scrolling a feed video out of the viewport.
  useEffect(() => {
    if (!active && player.playing) {
      player.pause();
    }
  }, [active, player]);

  useEffect(() => {
    const handle: VideoHandle = {
      cycleSpeed: () => {
        const next = nextPlaybackSpeed(rate);
        setRate(next);
        try {
          // oxlint-disable-next-line react/immutability -- expo-video's documented player API
          player.playbackRate = next;
        } catch {
          // Older runtimes ignore playbackRate; the label still updates.
        }
      },
      enterFullscreen: () => {
        void (async () => {
          try {
            await viewRef.current?.enterFullscreen();
          } catch {
            // Fullscreen unavailable (e.g. Expo Go); the video already fills
            // the viewer, so this is a no-op enhancement.
          }
        })();
      },
      seek: (seconds: number) => {
        try {
          // oxlint-disable-next-line react/immutability -- expo-video's documented player API
          player.currentTime = seconds;
        } catch {
          // Older runtimes reject a seek before the first frame; the rejected
          // seek leaves the playhead where it was.
        }
        // Resume rather than toggle: tapping a cue in a paused video should
        // play it, and toggling would pause a video that was already playing.
        // Same as the gust card's transcript seek. Kept outside the try so a
        // rejected seek never strands a paused video.
        player.play();
      },
      seekBy: (deltaSeconds: number) => {
        const target = clampSeekTarget(
          player.currentTime,
          deltaSeconds,
          player.duration
        );
        try {
          // oxlint-disable-next-line react/immutability -- expo-video's documented player API
          player.currentTime = target;
        } catch {
          // Older runtimes reject a seek before the first frame; the rejected
          // seek leaves the playhead where it was.
        }
      },
      toggleMute: () => {
        setMuted(!useVideoMuteStore.getState().isMuted);
      },
      togglePlay: () => {
        if (player.playing) {
          player.pause();
          return;
        }
        player.play();
      },
    };
    registerHandle(media.id, handle);
    return () => {
      registerHandle(media.id, null);
    };
  }, [media.id, player, rate, registerHandle, setMuted]);

  useEffect(() => {
    const subs = [
      player.addListener("timeUpdate", (payload) => {
        setCurrentTime(payload.currentTime);
      }),
      player.addListener("sourceLoad", (payload) => {
        if (Number.isFinite(payload.duration) && payload.duration > 0) {
          setDuration(payload.duration);
        }
      }),
      player.addListener("playingChange", (payload) => {
        setPlaying(payload.isPlaying);
      }),
      player.addListener("statusChange", (payload) => {
        if (payload.status === "error") {
          setFailed(true);
          setBuffering(false);
          return;
        }
        // Web shows its Spinner3D overlay on `waiting` and clears it on
        // `playing`. expo-video reports the same stall through `loading`.
        setBuffering(payload.status === "loading");
      }),
    ];
    player.play();
    return () => {
      for (const sub of subs) {
        sub.remove();
      }
      // useVideoPlayer releases playback before this effect's cleanup runs.
      // Calling pause here would touch an already-released native object.
    };
  }, [player]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cookie = await authClient.getCookie();
        const vtt =
          media.id.startsWith("https://") ||
          media.id.startsWith("/api/protocols/mastodon/attachment?")
            ? ""
            : await fetchCaptionsVtt(media.id, { apiBase, cookie });
        if (cancelled || !vtt) {
          return;
        }
        const parsed = parseWebVttCues(vtt);
        if (parsed.length > 0) {
          setFetchedCues(parsed);
        } else if (media.transcript) {
          setFetchedCues(
            splitTranscriptIntoTimedLines(
              media.transcript,
              player.duration || null
            )
          );
        }
      } catch {
        // Network errors leave the direct-transcript cues in place.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase, media.id, media.transcript, player]);

  const directCues = useMemo(
    () => cuesFromTranscript(media.transcript),
    [media.transcript]
  );
  const cues = fetchedCues.length > 0 ? fetchedCues : directCues;
  const activeCue = captionsEnabled ? findActiveCue(cues, currentTime) : null;

  useEffect(() => {
    onCues(media.id, cues);
  }, [cues, media.id, onCues]);

  if (failed) {
    return (
      <View style={styles.videoFailed}>
        <Text style={styles.videoFailedText}>Couldn't load this video.</Text>
      </View>
    );
  }

  return (
    <View style={styles.videoWrap}>
      <VideoView
        contentFit="contain"
        fullscreenOptions={{ enable: true }}
        nativeControls={false}
        player={player}
        ref={viewRef}
        style={styles.video}
      />
      {buffering && !failed ? (
        <View pointerEvents="none" style={styles.buffering}>
          <Spinner3D size={48} />
        </View>
      ) : null}
      {activeCue ? (
        <View pointerEvents="none" style={styles.captionRow}>
          <View style={styles.captionBox}>
            <Text numberOfLines={2} style={styles.captionText}>
              {activeCue.text}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

// Bottom-panel video control row, mirroring web's mobile panel row: the 48px
// play button + clock on the left; mute, speed, captions, transcript and
// fullscreen chips on the right (all size-5 icons). Drives the active surface
// through its handle; every press guards on null (gated or unmounted).
function VideoControlsRow({
  captionsEnabled,
  showTextControls = true,
  onToggleCaptions,
  onToggleTranscript,
  showTranscript,
  snapshot,
  video,
}: {
  captionsEnabled: boolean;
  showTextControls?: boolean;
  onToggleCaptions: () => void;
  onToggleTranscript: () => void;
  showTranscript: boolean;
  snapshot: VideoSnapshot;
  video: VideoHandle | null;
}) {
  const isMuted = useVideoMuteStore((state) => state.isMuted);
  return (
    <View style={styles.videoControls}>
      {
        // Web groups the play button and the clock in one left cluster, so the
        // clock keeps its natural width. Flat in the row it was the only
        // flexing child, and `minWidth: 0` let it shrink below its content and
        // break "0:10 / 0:10" onto two lines.
        <View style={styles.videoControlsLeft}>
          <Pressable
            accessibilityLabel={snapshot.playing ? "Pause video" : "Play video"}
            accessibilityRole="button"
            onPress={() => video?.togglePlay()}
          >
            <Gradient3D
              colors={ORANGE_GRADIENT}
              radius={9999}
              shadows={ACCENT_CHIP_SHADOWS}
              style={styles.playBtn}
            >
              {snapshot.playing ? (
                <Pause color="#ffffff" fill="#ffffff" size={20} />
              ) : (
                <Play color="#ffffff" fill="#ffffff" size={20} />
              )}
            </Gradient3D>
          </Pressable>
          <Text numberOfLines={1} style={styles.videoTime}>
            {formatPlaybackTime(snapshot.currentTime)} /{" "}
            {formatPlaybackTime(snapshot.duration)}
          </Text>
        </View>
      }
      <View style={styles.videoBtns}>
        <ChipButton
          label={isMuted ? "Unmute" : "Mute"}
          onPress={() => video?.toggleMute()}
        >
          {isMuted ? (
            <VolumeX color="#ffffff" size={20} />
          ) : (
            <Volume2 color="#ffffff" size={20} />
          )}
        </ChipButton>
        <ChipButton
          label="Playback speed"
          onPress={() => video?.cycleSpeed()}
          style={styles.speedChip}
        >
          <Text style={styles.speedText}>{snapshot.rate}x</Text>
        </ChipButton>
        {showTextControls ? (
          <>
            <ChipButton
              active={captionsEnabled}
              label={captionsEnabled ? "Disable captions" : "Enable captions"}
              onPress={onToggleCaptions}
            >
              <Subtitles
                color={captionsEnabled ? "#ff9500" : "#ffffff"}
                size={20}
              />
            </ChipButton>
            <ChipButton
              active={showTranscript}
              label={showTranscript ? "Hide transcript" : "Transcript"}
              onPress={onToggleTranscript}
            >
              <Speech
                color={showTranscript ? "#ff9500" : "#ffffff"}
                size={20}
              />
            </ChipButton>
          </>
        ) : null}
        <ChipButton label="Fullscreen" onPress={() => video?.enterFullscreen()}>
          <Maximize color="#ffffff" size={20} />
        </ChipButton>
      </View>
    </View>
  );
}

type MediaStatus = "error" | "loading" | "not-found" | "ready";

// A pager page that also carries the viewer's tap-to-toggle-chrome gesture.
//
// The handler deliberately lives here, inside the horizontal FlatList, rather
// than on an absolutely positioned overlay above it. RN's ReactViewGroup
// returns true from onTouchEvent for any view whose pointerEvents allows touch
// (`canBeTouchTarget` is true for the default AUTO), so a sibling Pressable
// covering the stage consumed every touch and the FlatList underneath never saw
// the gesture: horizontal paging broke, and so did the explicit-content reveal
// button, which sits in this subtree and was unreachable behind the overlay.
// Nested in the scroll view, a tap still fires while the pager takes over on
// drag - the same reason the feed's tappable cards can scroll.
function Page({
  children,
  onDoubleTap,
  onToggle,
  width,
}: {
  children: React.ReactNode;
  // Double-tap ±10s zones for the video stage, like web's half-screen
  // double-click zones. Images pass none, so their single tap still toggles
  // chrome immediately. When present, the single-tap toggle waits out the
  // double-tap window so one finger tap never both seeks and hides chrome.
  onDoubleTap?: (direction: "backward" | "forward") => void;
  onToggle: () => void;
  width: number;
}) {
  const lastTap = useRef(0);
  const pendingSingle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pendingSingle.current) {
        clearTimeout(pendingSingle.current);
      }
    },
    []
  );
  return (
    <Pressable
      accessibilityLabel="Toggle viewer controls"
      onPress={(event) => {
        if (!onDoubleTap) {
          onToggle();
          return;
        }
        const now = Date.now();
        if (now - lastTap.current < 300) {
          lastTap.current = 0;
          if (pendingSingle.current) {
            clearTimeout(pendingSingle.current);
            pendingSingle.current = null;
          }
          onDoubleTap(doubleTapDirection(event.nativeEvent.locationX, width));
          return;
        }
        lastTap.current = now;
        pendingSingle.current = setTimeout(() => {
          pendingSingle.current = null;
          onToggle();
        }, 280);
      }}
      style={[styles.page, { width }]}
    >
      {children}
    </Pressable>
  );
}

export function PostMediaScreen({
  communitySlug,
  initialIndex,
  initialPost,
  postHref,
  postId,
}: {
  // Community namespace guard (native twin of web PostMediaRoute's canonical
  // redirect): a namespaced a/[slug]/posts media route passes its slug; when
  // the loaded post belongs to another community, replace to its canonical
  // media address instead of showing it out of context. Omitted everywhere
  // else, so global behavior is unchanged.
  communitySlug?: string;
  initialIndex: number;
  initialPost?: FeedPost;
  // Where the close button lands when there is no back stack. Defaults to the
  // global post route; community-namespaced media routes pass their namespaced
  // post href so closing stays in the community, like web's getPostPath.
  postHref?: Href;
  postId: string;
}) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ mediaId?: string }>();
  const { user } = useSessionContext();
  const [saving, setSaving] = useState(false);
  const viewerId = user?.id;
  const { width } = useWindowDimensions();

  const cacheKey = postDetailKey(postId, viewerId, getApiBaseUrl());
  if (!postDetailCache.read(cacheKey)) {
    const preview = findCachedFeedPost(postId, viewerId);
    if (preview) {
      postDetailCache.seed(cacheKey, preview);
    }
  }
  const cachedPost = initialPost ?? postDetailCache.read(cacheKey)?.post;
  const cachedIndex = resolvePostMediaIndex(
    cachedPost?.attachments,
    initialIndex,
    params.mediaId
  );
  const [status, setStatus] = useState<MediaStatus>(() =>
    cachedIndex === null ? "loading" : "ready"
  );
  const [post, setPost] = useState<FeedPost | null>(() => cachedPost ?? null);
  const [currentIndex, setCurrentIndex] = useState(
    () => cachedIndex ?? initialIndex
  );
  const [uiVisible, setUiVisible] = useState(true);
  // The persisted captions preference (web's VideoCaptionsHydration): the
  // viewer shares the same flag the feed tiles read.
  useEffect(() => {
    void hydrateVideoCaptions();
  }, []);
  const captionsEnabled = useVideoCaptionsStore((state) => state.showCaptions);
  const setCaptionsEnabled = useVideoCaptionsStore(
    (state) => state.setShowCaptions
  );
  const [showTranscript, setShowTranscript] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [showEddies, setShowEddies] = useState(false);
  const pagerRef = useRef<FlatList<FeedMedia>>(null);
  const videoHandles = useRef(new Map<string, VideoHandle>());
  const activeMediaIdRef = useRef<string | null>(null);
  const [activeVideoHandle, setActiveVideoHandle] =
    useState<VideoHandle | null>(null);
  const [videoSnap, setVideoSnap] = useState<VideoSnapshot>({
    currentTime: 0,
    duration: 0,
    playing: false,
    rate: 1,
  });
  const publishVideoSnap = useCallback((snapshot: VideoSnapshot) => {
    setVideoSnap(snapshot);
  }, []);
  // Tap anywhere on the stage toggles the chrome; bound to each page, which is
  // inside the pager, rather than to an overlay above it (see Page).
  const toggleUi = useCallback(() => {
    setUiVisible((value) => !value);
  }, []);
  const registerVideoHandle = useCallback(
    (mediaId: string, handle: VideoHandle | null) => {
      if (handle) {
        videoHandles.current.set(mediaId, handle);
      } else {
        videoHandles.current.delete(mediaId);
      }
      // Surfaces stay mounted across pages; mirror the visible one to state
      // (registration alone fires only on mount/unmount).
      if (mediaId === activeMediaIdRef.current) {
        setActiveVideoHandle(handle);
      }
    },
    []
  );

  useEffect(() => {
    if (initialPost?.external) {
      return;
    }
    let cancelled = false;
    const cached = postDetailCache.read(cacheKey)?.post;
    const index = resolvePostMediaIndex(
      cached?.attachments,
      initialIndex,
      params.mediaId
    );
    // oxlint-disable-next-line react/set-state-in-effect -- a route/account change restores that viewer's cached media
    setPost(cached ?? null);
    // oxlint-disable-next-line react/set-state-in-effect -- restore the selected attachment when the route changes
    setCurrentIndex(index ?? initialIndex);
    // oxlint-disable-next-line react/set-state-in-effect -- a cache hit paints immediately while revalidation runs
    setStatus(index === null ? "loading" : "ready");
    void (async () => {
      try {
        const apiBase = getApiBaseUrl();
        const cookie = await authClient.getCookie();
        const detail = await postDetailCache.load(cacheKey, () =>
          fetchPostDetail(postId, { apiBase, cookie })
        );
        if (cancelled) {
          return;
        }
        // ?mediaId= (profile-gallery deep link) wins over the URL segment,
        // like web's resolveCanonicalMedia.
        const resolved = resolvePostMediaIndex(
          detail.post.attachments,
          initialIndex,
          params.mediaId
        );
        if (resolved === null) {
          setPost(null);
          setStatus("not-found");
          return;
        }
        setPost(detail.post);
        setCurrentIndex(resolved);
        setStatus("ready");
      } catch (error) {
        if (cancelled) {
          return;
        }
        const code =
          error && typeof error === "object" && "status" in error
            ? Number((error as { status: unknown }).status)
            : 0;
        if (code === 404 || code === 401 || code === 403) {
          setPost(null);
          setStatus("not-found");
        } else {
          setStatus(index === null ? "error" : "ready");
        }
        logWarn("post.media_failed", {
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
    // Initial load only; index changes stay local (no remount, like web).
  }, [cacheKey, postId, params.mediaId, initialIndex, initialPost]);

  const apiBase = getApiBaseUrl();
  const media = useMemo(
    () => (Array.isArray(post?.attachments) ? post.attachments : []),
    [post]
  );
  const currentMedia = media[currentIndex];
  const showAiBadge =
    currentMedia?.aiGenerated === true && !isAudioMedia(currentMedia);

  const requireLogin = useCallback(() => {
    router.push("/(auth)/login");
  }, [router]);

  useEffect(() => {
    if (!communitySlug || status !== "ready" || !post) {
      return;
    }
    const actual = post.community?.slug ?? null;
    if (actual !== communitySlug) {
      router.replace(
        actual
          ? `/a/${actual}/posts/${post.id}/media/${currentIndex}`
          : `/posts/${post.id}/media/${currentIndex}`
      );
    }
  }, [communitySlug, currentIndex, post, router, status]);

  const handleClose = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (initialPost?.external) {
      router.replace({
        params: { uri: initialPost.external.id },
        pathname: "/external-post",
      });
      return;
    }
    router.replace(
      postHref ?? { params: { postId }, pathname: "/posts/[postId]" }
    );
  }, [postHref, postId, router, initialPost]);

  const reduceMotion = useReducedMotion();
  const goTo = useCallback(
    (index: number) => {
      if (media.length === 0) {
        return;
      }
      const next = (index + media.length) % media.length;
      setCurrentIndex(next);
      pagerRef.current?.scrollToIndex({
        animated: !reduceMotion && Math.abs(next - currentIndex) === 1,
        index: next,
      });
      // The route URL keeps the entry index (shareable entry point); paging
      // stays local with no remount, like web's replaceState onNavigate.
    },
    [currentIndex, media.length, reduceMotion]
  );

  const author = post?.user;
  const displayName = author?.displayName || author?.username || "Anonymous";
  const username = author?.username ?? "unknown";
  const avatarUri = author?.avatarUrl
    ? resolveProfileImageUrl(author.avatarUrl, apiBase)
    : null;
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Resolved transcript cues per media id. The sheet has to read these rather
  // than `currentMedia.transcript` on its own: a video whose transcript only
  // exists as a VTT track renders captions from the fetch and would otherwise
  // report no transcript at all.
  const [cuesByMedia, setCuesByMedia] = useState<
    Record<string, TranscriptCue[]>
  >({});
  const publishCues = useCallback((mediaId: string, cues: TranscriptCue[]) => {
    setCuesByMedia((previous) =>
      previous[mediaId] === cues ? previous : { ...previous, [mediaId]: cues }
    );
  }, []);

  const transcriptCues = useMemo(() => {
    if (!currentMedia) {
      return [];
    }
    return (
      cuesByMedia[currentMedia.id] ??
      cuesFromTranscript(currentMedia.transcript)
    );
  }, [cuesByMedia, currentMedia]);

  // Paging keeps every surface mounted, so re-mirror the visible handle on
  // index change (registration fires only on mount/unmount).
  useEffect(() => {
    activeMediaIdRef.current = currentMedia?.id ?? null;
    // oxlint-disable-next-line react/set-state-in-effect -- page change re-mirrors the mounted handle; steady state is registration-driven
    setActiveVideoHandle(
      currentMedia ? (videoHandles.current.get(currentMedia.id) ?? null) : null
    );
  }, [currentMedia]);

  if (status === "loading") {
    return <MediaRouteSkeleton />;
  }

  if (!post || !currentMedia || status !== "ready") {
    const missing = status === "not-found";
    return (
      <View
        style={[styles.loadingRoot, { backgroundColor: theme.containerBg }]}
      >
        <Image
          contentFit="contain"
          source={missing ? notFoundImage : errorImage}
          style={styles.stateArt}
        />
        <Text style={[styles.stateTitle, { color: theme.inputText }]}>
          {missing ? "Media not found" : "Couldn't load this media"}
        </Text>
        <Pressable
          accessibilityLabel="Back to post"
          accessibilityRole="button"
          hitSlop={6}
          onPress={handleClose}
          style={({ pressed }) => [pressed && styles.circleBtnPressed]}
        >
          <Gradient3D
            colors={ORANGE_GRADIENT}
            radius={9999}
            shadows={ACCENT_CHIP_SHADOWS}
            style={styles.loginBtn}
          >
            <Text style={styles.loginText}>Back to post</Text>
          </Gradient3D>
        </Pressable>
      </View>
    );
  }

  const renderPage = ({ item, index }: { item: FeedMedia; index: number }) => {
    const active = index === currentIndex;
    // Double-tap zones only wrap the active video stage; images keep the
    // immediate single-tap toggle.
    const stageDoubleTap =
      isVideoMedia(item) && active
        ? (direction: "backward" | "forward") => {
            videoHandles.current
              .get(item.id)
              ?.seekBy(
                direction === "backward"
                  ? -DOUBLE_TAP_SEEK_SECONDS
                  : DOUBLE_TAP_SEEK_SECONDS
              );
          }
        : undefined;
    if (post.moderated) {
      return (
        <Page onToggle={toggleUi} width={width}>
          <View style={styles.moderatedWrap}>
            <ModeratedNotice />
          </View>
        </Page>
      );
    }
    const body = (() => {
      if (isVideoMedia(item)) {
        if (!active) {
          return (
            <Image
              cachePolicy={imageCachePolicy(
                mediaPosterUrl(apiBase, item.id, item.thumbnailKey)
              )}
              contentFit="contain"
              source={{
                uri: mediaPosterUrl(apiBase, item.id, item.thumbnailKey),
              }}
              style={styles.media}
            />
          );
        }
        return (
          <VideoSurface
            active={active}
            apiBase={apiBase}
            captionsEnabled={captionsEnabled}
            media={item}
            onCues={publishCues}
            onSnapshot={publishVideoSnap}
            registerHandle={registerVideoHandle}
          />
        );
      }
      if (isAudioMedia(item)) {
        return (
          <View style={styles.audioWrap}>
            <AudioRow apiBase={apiBase} media={item} />
          </View>
        );
      }
      return (
        <GalleryImage
          key={item.id}
          active={active}
          item={item}
          index={index}
          apiBase={apiBase}
        />
      );
    })();
    if (post.explicitContent) {
      return (
        <Page onDoubleTap={stageDoubleTap} onToggle={toggleUi} width={width}>
          <ExplicitGate
            apiBase={apiBase}
            attachments={media}
            revealKey={post.id}
          >
            {body}
          </ExplicitGate>
        </Page>
      );
    }
    return (
      <Page onDoubleTap={stageDoubleTap} onToggle={toggleUi} width={width}>
        {body}
      </Page>
    );
  };

  return (
    // Full-bleed stage: no top padding, so the media centres in the true
    // viewport the way web's viewer does. Insetting the root by insets.top
    // shrank the stage and pushed the image's centre down by half the inset,
    // which is what read as "not vertically centred". The close/share buttons
    // already offset themselves by insets.top, so they stay clear of the
    // status bar.
    <View style={styles.root}>
      <FlatList
        key={`${postId}:${params.mediaId ?? initialIndex}`}
        data={media}
        getItemLayout={(_, index) => ({
          index,
          length: width,
          offset: width * index,
        })}
        horizontal
        initialScrollIndex={Math.min(currentIndex, media.length - 1)}
        keyExtractor={(item) => item.id}
        onMomentumScrollEnd={(event) => {
          const next = Math.round(event.nativeEvent.contentOffset.x / width);
          if (next !== currentIndex && media[next]) {
            setCurrentIndex(next);
          }
        }}
        pagingEnabled
        ref={pagerRef}
        renderItem={renderPage}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
        style={styles.pager}
      />
      {uiVisible ? (
        <>
          <Pressable
            accessibilityLabel="Close viewer"
            accessibilityRole="button"
            onPress={handleClose}
            style={({ pressed }) => [
              styles.closeBtn,
              { top: insets.top + 12 },
              pressed && styles.circleBtnPressed,
            ]}
          >
            <Gradient3D
              colors={DARK_CHIP_GRADIENT}
              radius={9999}
              shadows={VIEWER_CHIP_SHADOWS}
              style={styles.chromeBtn}
            >
              <X color="#ffffff" size={20} />
            </Gradient3D>
          </Pressable>
          <View style={[styles.mediaActions, { top: insets.top + 12 }]}>
            {user &&
            !post.moderated &&
            (currentMedia.type === "IMAGE" || currentMedia.type === "VIDEO") ? (
              <Pressable
                accessibilityLabel="Save media"
                accessibilityRole="button"
                disabled={saving}
                accessibilityState={{ busy: saving }}
                style={{ opacity: saving ? 0.55 : 1 }}
                onPress={async () => {
                  setSaving(true);
                  try {
                    await saveMedia(post, currentMedia);
                    toast({ title: "Saved to your gallery" });
                  } catch (error) {
                    toast({
                      title:
                        error instanceof Error
                          ? error.message
                          : "Couldn’t save media",
                      variant: "destructive",
                    });
                  }
                  setSaving(false);
                }}
              >
                <Gradient3D
                  colors={DARK_CHIP_GRADIENT}
                  radius={9999}
                  shadows={VIEWER_CHIP_SHADOWS}
                  style={styles.chromeBtn}
                >
                  <Download color="#fff" size={18} />
                </Gradient3D>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel="Share this media"
              accessibilityRole="button"
              onPress={() => {
                if (post.external) {
                  void Share.share({
                    message: `${post.content}\n${externalShareUrl(post.external.id)}`,
                  });
                } else {
                  setShareOpen(true);
                }
              }}
              style={({ pressed }) => [pressed && styles.circleBtnPressed]}
            >
              <Gradient3D
                colors={DARK_CHIP_GRADIENT}
                radius={9999}
                shadows={VIEWER_CHIP_SHADOWS}
                style={styles.chromeBtn}
              >
                <Share2 color="#ffffff" size={18} />
              </Gradient3D>
            </Pressable>
          </View>
          {media.length > 1 ? (
            <>
              <Pressable
                accessibilityLabel="Previous media"
                accessibilityRole="button"
                onPress={() => goTo(currentIndex - 1)}
                style={({ pressed }) => [
                  styles.prevBtn,
                  pressed && styles.circleBtnPressed,
                ]}
              >
                <Gradient3D
                  colors={DARK_CHIP_GRADIENT}
                  radius={9999}
                  shadows={VIEWER_CHIP_SHADOWS}
                  style={{ width: 44, height: 44 }}
                >
                  <ChevronLeft color="#ffffff" size={22} />
                </Gradient3D>
              </Pressable>
              <Pressable
                accessibilityLabel="Next media"
                accessibilityRole="button"
                onPress={() => goTo(currentIndex + 1)}
                style={({ pressed }) => [
                  styles.nextBtn,
                  pressed && styles.circleBtnPressed,
                ]}
              >
                <Gradient3D
                  colors={DARK_CHIP_GRADIENT}
                  radius={9999}
                  shadows={VIEWER_CHIP_SHADOWS}
                  style={{ width: 44, height: 44 }}
                >
                  <ChevronRight color="#ffffff" size={22} />
                </Gradient3D>
              </Pressable>
              <View
                pointerEvents="none"
                style={[styles.counterWrap, { top: insets.top + 16 }]}
              >
                <View style={styles.counter}>
                  <Text style={styles.counterText}>
                    {currentIndex + 1} / {media.length}
                  </Text>
                </View>
              </View>
            </>
          ) : null}
        </>
      ) : null}

      {uiVisible ? (
        <View style={styles.panel}>
          <LinearGradient
            colors={[
              "rgba(0, 0, 0, 0)",
              "rgba(0, 0, 0, 0.7)",
              "rgba(0, 0, 0, 0.95)",
            ]}
            locations={[0, 0.4, 1]}
            style={styles.scrim}
          />
          <View
            style={[
              styles.panelBody,
              { paddingBottom: Math.max(12, insets.bottom) },
            ]}
          >
            <View style={styles.userRow}>
              <Image
                contentFit="cover"
                onError={() => setAvatarFailed(true)}
                source={
                  avatarUri && !avatarFailed
                    ? { uri: avatarUri }
                    : avatarPlaceholder
                }
                style={styles.avatar}
              />
              <View style={styles.userTitles}>
                <View style={styles.nameRow}>
                  <Text numberOfLines={1} style={styles.name}>
                    {displayName}
                  </Text>
                  {post.external ? (
                    <ExternalSourceIcon source={post.external.source} />
                  ) : (
                    <UserBadge
                      badge={author?.badge}
                      badges={author?.badges}
                      communityRoles={author?.communityMemberships}
                    />
                  )}
                </View>
                <Text numberOfLines={1} style={styles.handle}>
                  @{username}
                </Text>
              </View>
            </View>

            {post.content ? (
              <View style={styles.contentWrap}>
                <BioContent
                  compactBlankLines
                  sourceProvider={post.external?.source}
                  sourceSegments={post.external?.segments}
                  apiBase={apiBase}
                  bio={post.content}
                  textColor="rgba(255, 255, 255, 0.9)"
                />
              </View>
            ) : null}

            {showAiBadge ||
            (currentMedia.altText ?? currentMedia.generatedAltText) ? (
              <View style={styles.badges}>
                {showAiBadge ? (
                  <AiGeneratedBadge inline media={currentMedia} />
                ) : null}
                {(currentMedia.altText ?? currentMedia.generatedAltText) ? (
                  <AltBadge
                    text={
                      currentMedia.altText ??
                      currentMedia.generatedAltText ??
                      ""
                    }
                  />
                ) : null}
              </View>
            ) : null}

            <View style={styles.actions}>
              <View style={styles.actionsLeft}>
                <Pressable
                  accessibilityLabel="View eddies"
                  accessibilityRole="button"
                  onPress={() => {
                    setShowEddies(true);
                  }}
                  style={styles.eddiesBtn}
                >
                  <Gradient3D
                    colors={DARK_CHIP_GRADIENT}
                    radius={9999}
                    shadows={VIEWER_CHIP_SHADOWS}
                    style={styles.eddiesChip}
                  >
                    <MessageSquare
                      color="#ffffff"
                      fill={
                        (post._count?.comments ?? 0) > 0 ? "#ffffff" : "none"
                      }
                      size={MEDIA_ACTION_GLYPH}
                    />
                    <Text style={styles.eddiesText}>
                      {post._count?.comments ?? 0}
                    </Text>
                  </Gradient3D>
                </Pressable>
                {post.external ? (
                  <ExternalVoteAction
                    inactiveColor="#ffffff"
                    labelColor="#ffffff"
                    size={MEDIA_ICON_SIZE}
                    post={post.external}
                  />
                ) : (
                  <VoteCluster
                    aura={post.aura ?? 0}
                    authorName={displayName}
                    inactiveColor="#ffffff"
                    labelColor="#ffffff"
                    onRequireLogin={requireLogin}
                    postId={post.id}
                    size={MEDIA_ICON_SIZE}
                    userVote={getUserVote(post)}
                    viewerId={viewerId ?? null}
                  />
                )}
              </View>
              <View style={styles.actionsRight}>
                <Pressable
                  accessibilityLabel="Share this media"
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={() => {
                    if (post.external) {
                      void Share.share({
                        message: `${post.content}\n${externalShareUrl(post.external.id)}`,
                      });
                    } else {
                      setShareOpen(true);
                    }
                  }}
                  style={styles.mediaActionHit}
                >
                  <Share2 color="#ffffff" size={MEDIA_ACTION_GLYPH} />
                </Pressable>
                {post.external ? (
                  <ExternalBookmarkAction
                    inactiveColor="#ffffff"
                    size={MEDIA_ICON_SIZE}
                    post={post.external}
                  />
                ) : (
                  <BookmarkToggle
                    inactiveColor="#ffffff"
                    initialBookmarked={isBookmarkedByUser(post, viewerId)}
                    onRequireLogin={requireLogin}
                    postId={post.id}
                    size={MEDIA_ICON_SIZE}
                    viewerId={viewerId ?? null}
                  />
                )}
              </View>
            </View>
            {currentMedia && isVideoMedia(currentMedia) && !post.moderated ? (
              <VideoControlsRow
                showTextControls={!post.external}
                captionsEnabled={captionsEnabled}
                onToggleCaptions={() => setCaptionsEnabled(!captionsEnabled)}
                onToggleTranscript={() => setShowTranscript((value) => !value)}
                showTranscript={showTranscript}
                snapshot={videoSnap}
                video={activeVideoHandle}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {
        // Web's phone eddies drawer, the same component the gusts page uses.
        // This was an unreachable bare Modal - nothing ever set showEddies - so
        // the comments surface here was a flat grey sheet instead of the reels
        // panel with its close row, spring slide-up and keyboard avoidance.
        <GustEddiesSheet
          restriction={replyRestriction(post, viewerId)}
          onClose={() => {
            setShowEddies(false);
          }}
          postId={showEddies ? post.id : null}
          viewerId={viewerId}
        />
      }

      {
        // Web's VideoTranscriptDrawer, the same component the gust card uses.
        // The page had a bare title over plain text lines: no grab handle, no
        // Zeph header, no copy, no search, no cue timestamps and no tap to
        // seek. Reusing the shared drawer is what keeps the two in parity.
        showTranscript && !post.external && isVideoMedia(currentMedia) ? (
          <TranscriptDrawer
            cues={transcriptCues}
            currentTime={videoSnap.currentTime}
            loading={false}
            onClose={() => setShowTranscript(false)}
            onSeek={(seconds) => {
              activeVideoHandle?.seek(seconds);
            }}
            rawTranscript={currentMedia.transcript}
          />
        ) : null
      }

      <ShareSheet
        onClose={() => setShareOpen(false)}
        post={shareOpen ? post : null}
        // Web's caller-passed thumbnail: the currently viewed media (GIFs
        // bypass variants to preserve animation), not just the first
        // attachment the sheet would fall back to.
        thumbnail={
          shareOpen && currentMedia
            ? mediaGridImageUrl(apiBase, currentMedia)
            : null
        }
      />
    </View>
  );
}

function GalleryImage({
  active,
  item,
  index,
  apiBase,
}: {
  active: boolean;
  item: FeedMedia;
  index: number;
  apiBase: string;
}) {
  const full = mediaImageUrl(apiBase, item);
  const preview = mediaGridImageUrl(apiBase, item);
  const [failure, setFailure] = useState<{ url: string; restores: number }>();
  const { offline, restores } = useConnectivity();
  const failedUrl = failure?.restores === restores ? failure.url : undefined;
  const url = failedUrl ? preview : full;
  const retry = useMastodonPhotoRetry(item.id, () =>
    setFailure({ url, restores })
  );
  if (failedUrl === preview) {
    return (
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Image
          source={errorImage}
          style={{ width: 96, height: 96 }}
          contentFit="contain"
        />
        <Text
          className="text-base text-white"
          style={{ fontFamily: "SofiaProBold" }}
        >
          {offline ? "Photo unavailable offline" : "Photo didn’t load"}
        </Text>
        {offline ? null : (
          <SettingsButton
            label="Try again"
            onPress={() => setFailure(undefined)}
          />
        )}
      </View>
    );
  }
  return (
    <Image
      key={`${url}:${retry.attempt}`}
      accessibilityLabel={item.altText ?? `Media item ${index + 1}`}
      cachePolicy={imageCachePolicy(url, isGifMedia(item))}
      contentFit="contain"
      source={{ uri: url }}
      style={styles.media}
      onLoad={retry.handleLoad}
      onError={
        active && !offline
          ? retry.handleError
          : () => setFailure({ url, restores })
      }
    />
  );
}

const styles = StyleSheet.create({
  actions: {
    alignItems: "center",
    borderTopColor: "rgba(255, 255, 255, 0.1)",
    borderTopWidth: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 12,
    paddingTop: 12,
  },
  actionsLeft: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  actionsRight: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  altBadge: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 6,
    minHeight: 24,
    minWidth: 0,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  altKind: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 10,
    fontWeight: "normal",
  },
  altText: {
    color: "#ffffff",
    flex: 1,
    fontFamily: "SofiaProMed",
    fontSize: 10,
    fontWeight: "normal",
    minWidth: 0,
  },
  audioWrap: {
    paddingHorizontal: 16,
    width: "100%",
  },
  avatar: {
    borderRadius: 9999,
    height: 40,
    width: 40,
  },
  badges: {
    alignItems: "flex-start",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  buffering: {
    alignItems: "center",
    height: "100%",
    justifyContent: "center",
    position: "absolute",
    width: "100%",
  },
  captionBox: {
    backgroundColor: "rgba(0, 0, 0, 0.85)",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  captionRow: {
    alignItems: "center",
    bottom: 96,
    left: 12,
    paddingHorizontal: 8,
    position: "absolute",
    right: 12,
  },
  captionText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontWeight: "normal",
    lineHeight: 15,
    textAlign: "center",
  },
  chip: {
    height: 44,
    width: 44,
  },
  chromeBtn: {
    height: 40,
    width: 40,
  },
  circleBtnPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.97 }],
  },
  closeBtn: {
    borderRadius: 9999,
    left: 12,
    position: "absolute",
    top: 12,
    zIndex: 30,
  },
  contentWrap: {
    marginTop: 10,
  },
  counter: {
    backgroundColor: "rgba(0, 0, 0, 0.4)",
    borderRadius: 9999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  counterText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
  },
  counterWrap: {
    alignItems: "center",
    left: 0,
    position: "absolute",
    right: 0,
    zIndex: 30,
  },
  eddiesBtn: {
    borderRadius: 9999,
  },
  eddiesChip: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    height: MEDIA_EDDIE_HEIGHT,
    justifyContent: "center",
    minWidth: MEDIA_EDDIE_HEIGHT,
    paddingHorizontal: 14,
  },
  eddiesText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontVariant: ["tabular-nums"],
    fontWeight: "normal",
    lineHeight: 18,
  },
  handle: {
    color: "rgba(255, 255, 255, 0.7)",
    fontFamily: "SofiaProReg",
    fontSize: 13,
    fontWeight: "normal",
  },
  iconHit: {
    alignItems: "center",
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  loadingRoot: {
    alignItems: "center",
    backgroundColor: "#000000",
    flex: 1,
    gap: 12,
    justifyContent: "center",
    padding: 24,
  },
  loginBtn: {
    alignItems: "center",
    flexDirection: "row",
    height: 44,
    justifyContent: "center",
    marginTop: 8,
    paddingHorizontal: 24,
  },
  loginText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
  },
  media: {
    height: "100%",
    width: "100%",
  },
  mediaActionHit: {
    alignItems: "center",
    height: MEDIA_ICON_SIZE,
    justifyContent: "center",
    width: MEDIA_ICON_SIZE,
  },
  moderatedWrap: {
    paddingHorizontal: 24,
    width: "100%",
  },
  mediaActions: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    position: "absolute",
    right: 12,
    zIndex: 30,
  },
  name: {
    color: "#ffffff",
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 15,
    fontWeight: "normal",
    minWidth: 0,
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  nextBtn: {
    borderRadius: 9999,
    marginTop: -22,
    position: "absolute",
    right: 12,
    top: "50%",
    zIndex: 30,
  },
  page: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
  },
  pager: {
    // The media stage fills the viewport like web's flex-1 media area, so
    // pages have a definite height and the image centers dead-on. Without
    // this the list collapses to content height and percentage-sized media
    // resolves against an indefinite parent and drifts.
    flex: 1,
  },
  panel: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    zIndex: 20,
  },
  panelBody: {
    paddingHorizontal: 12,
    paddingTop: 64,
  },
  playBtn: {
    height: 48,
    width: 48,
  },
  prevBtn: {
    borderRadius: 9999,
    left: 12,
    marginTop: -22,
    position: "absolute",
    top: "50%",
    zIndex: 30,
  },
  root: {
    backgroundColor: "#000000",
    flex: 1,
  },
  scrim: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  speedChip: {
    height: 44,
    minWidth: 44,
    paddingHorizontal: 6,
    width: "auto",
  },
  speedText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
  },
  stateArt: {
    height: 160,
    width: "100%",
  },
  stateTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 16,
    fontWeight: "normal",
    textAlign: "center",
  },
  userRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  userTitles: {
    flex: 1,
    minWidth: 0,
  },
  video: {
    height: 320,
    width: "100%",
  },
  videoBtns: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  videoControls: {
    alignItems: "center",
    borderTopColor: "rgba(255, 255, 255, 0.1)",
    borderTopWidth: 1,
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
    marginTop: 12,
    paddingTop: 12,
    width: "100%",
  },
  videoControlsLeft: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  videoFailed: {
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  videoFailedText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
  },
  videoTime: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontVariant: ["tabular-nums"],
    fontWeight: "normal",
  },
  videoWrap: {
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
  },
});
