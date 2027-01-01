import { fitPreviewFrame, mediaAspect } from "@asm/ui/lib/post-preview-layout";
import { useRecyclingState } from "@shopify/flash-list";
import {
  requireNativeView,
  requireOptionalNativeModule,
  useEventListener,
} from "expo";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
// Post media gallery: single / 2-grid / 3-5 bento / 6+ overflow layouts,
// video previews, audio rows, the explicit-content gate and the moderated
// notice. Mirrors web's MediaPreviews + ExplicitContentGate arrangement.
// The containing card owns preview navigation. Playback pills stay inline.
import { Image } from "expo-image";
import type { ImageProps, ImageRef } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useIsFocused } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import type { VideoPlayer, VideoPlayerStatus } from "expo-video";
import { Maximize2, Pause, Play, Volume2, VolumeX } from "lucide-react-native";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode, RefObject } from "react";
import {
  Animated,
  AppState,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import type { ViewProps, ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import errorImage from "@/assets/images/error.png";
import noMediaImage from "@/assets/images/nomedia.png";
import nosearchImage from "@/assets/images/nosearch.png";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { authClient } from "@/features/auth/lib/auth-client";
import { createPlaybackClock } from "@/features/gusts/lib/playback-clock";
import type { PlaybackClock } from "@/features/gusts/lib/playback-clock";
import { useNetworkPlayback } from "@/features/network/state/use-network-playback";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import {
  APPLE_PANEL_SHADOWS,
  APPLE_PANEL_SHADOWS_DARK,
  LOGIN_BUTTON_PRESSED_SHADOWS,
  LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT,
  LOGIN_BUTTON_SHADOWS,
  LOGIN_BUTTON_SHADOWS_LIGHT,
  useAppTheme,
} from "@/theme";

import { supportsExplicitBlur } from "../lib/explicit-cover";
import { fetchCaptionsVtt, fetchWavePeaks } from "../lib/feed-api";
import type { FeedMedia, FeedPost } from "../lib/feed-types";
import { isMediaActivityVisible } from "../lib/media-activity";
import {
  mediaDimensionsCache,
  mediaDimensionsKey,
  rememberMediaDimensions,
} from "../lib/media-dimensions";
import {
  formatFileName,
  isAudioMedia,
  isVideoMedia,
  mediaAudioUrl,
  feedImagePixelWidth,
  feedPreviewImageUrl,
  mediaGridImageUrl,
  mediaImageUrl,
  isGifMedia,
  mediaVideoSource,
  nextVideoSource,
  videoPosterUrl,
} from "../lib/media-url";
import type { VideoSourceStep } from "../lib/media-url";
import {
  cuesFromTranscript,
  findActiveCue,
  parseWebVttCues,
  splitTranscriptIntoTimedLines,
} from "../lib/transcript-cues";
import type { TranscriptCue } from "../lib/transcript-cues";
import { resumeSeconds, videoHandoff } from "../lib/video-handoff";
import {
  isFeedMediaActive,
  subscribeFeedMediaActivity,
  isAutoplayPost,
  setAutoplayPostId,
  isPostVisible,
  subscribeAutoplayPost,
  subscribePostVisibility,
} from "../lib/visible-posts";
import {
  EQ_BAR_COUNT,
  EQ_FALLBACK_HEIGHTS,
  EQ_PERIOD_MS,
  eqBarInterpolation,
  shapeWaveform,
} from "../lib/waveform";
import { useMediaPreviewStore } from "../state/media-preview-store";
import { useVideoCaptionsStore } from "../state/video-captions-store";
import { useVideoMuteStore } from "../state/video-mute-store";
import { AiGeneratedBadge } from "./ai-generated-badge";
import { ConcealedMediaCover } from "./concealed-media-cover";
import { MediaHold, MediaPostContext } from "./media-hold";

// Feed cards keep their complete poster/chrome while native media resources
// follow viewport activity. Detail screens have no feed activity restriction.
export const FeedMediaScope = createContext<string | null>(null);

const MediaActivityContext = createContext<{
  active: boolean | undefined;
  focused: boolean;
  postId: string;
} | null>(null);

function useMediaActivity(
  fallbackPostId = "",
  trackAutoplay = false,
  enabled = true
) {
  const context = useContext(MediaActivityContext);
  const feedScope = useContext(FeedMediaScope);
  const postId = context?.postId ?? fallbackPostId;
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!enabled) {
        return () => null;
      }
      const stopFeed = feedScope
        ? subscribeFeedMediaActivity(feedScope, notify)
        : () => null;
      const stopVisibility = subscribePostVisibility(postId, notify);
      const stopAutoplay = trackAutoplay
        ? subscribeAutoplayPost(postId, notify)
        : undefined;
      const stopPreview = useMediaPreviewStore.subscribe(notify);
      const appStateSubscription = AppState.addEventListener("change", notify);
      return () => {
        stopFeed();
        stopVisibility();
        stopAutoplay?.();
        stopPreview();
        appStateSubscription.remove();
      };
    },
    [enabled, feedScope, postId, trackAutoplay]
  );
  const getSnapshot = useCallback(() => {
    if (!enabled) {
      return "false:false";
    }
    const visible = isMediaActivityVisible({
      active: context?.active,
      feedActive:
        (feedScope === null || isFeedMediaActive(feedScope)) &&
        !useMediaPreviewStore.getState().request,
      focused: context?.focused ?? true,
      foreground: AppState.currentState === "active",
      inViewport: isPostVisible(postId),
      viewportRequired: feedScope !== null && Boolean(fallbackPostId),
    });
    return `${visible}:${trackAutoplay && visible && isAutoplayPost(postId)}`;
  }, [
    enabled,
    context?.active,
    context?.focused,
    fallbackPostId,
    feedScope,
    postId,
    trackAutoplay,
  ]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [visible, owner] = snapshot.split(":");
  return { autoplayOwner: owner === "true", visible: visible === "true" };
}

interface GalleryProps {
  // Whether the containing screen/tab is on screen. A backgrounded feed (a
  // mounted-but-inactive home tab) passes false so its lone-video autoplay
  // stops; everything else leaves it unset (treated as active).
  active?: boolean;
  apiBase: string;
  attachments: FeedMedia[];
  // Feed and detail cards open the selected gallery attachment.
  onPressMedia?: (index: number) => void;
  postId: string;
  post?: FeedPost;
}

// A decoded thumbnail can differ from the original or arrive after the reader
// has scrolled past it. Keep the allocated frame until this cell is recycled.
function usePreviewRatio(
  media: FeedMedia,
  dimensionsKey: string,
  fallback: number
) {
  const [ratio] = useRecyclingState(() => {
    const cached = mediaDimensionsCache.get(dimensionsKey);
    return mediaAspect(
      media,
      cached ? mediaAspect(cached, fallback) : fallback
    );
  }, [dimensionsKey]);
  return ratio;
}

export function ActivityFeedImage({
  postId,
  ...props
}: ImageProps & { postId?: string }) {
  // Start paused. Only animated assets need viewport and lifecycle listeners.
  const [animatedKey, setAnimatedKey] = useState<string | null>(null);
  const key = props.recyclingKey ?? postId ?? "";
  const animated = animatedKey === key;
  const { visible } = useMediaActivity(postId, false, animated);
  const imageRef = useRef<Image>(null);

  const synchronizeAnimation = useCallback(() => {
    const image = imageRef.current;
    if (!image || !animated) {
      return;
    }
    // autoplay controls initial loading; the native methods also pause an
    // already-loaded GIF and resume it without replacing its displayed frame.
    const update = visible ? image.startAnimating() : image.stopAnimating();
    // oxlint-disable-next-line promise/prefer-await-to-then -- native view can disappear before its asynchronous animation call completes
    void update.catch(() => {
      // Navigation can dispose the native image before this command arrives.
    });
  }, [animated, visible]);
  useEffect(synchronizeAnimation, [synchronizeAnimation]);
  return (
    <Image
      {...props}
      transition={Platform.OS === "android" ? 0 : props.transition}
      autoplay={visible}
      ref={imageRef}
      onLoad={(event) => {
        // Native decoding detects GIF/APNG/WebP even when feed MIME is absent.
        setAnimatedKey(event.source.isAnimated === false ? null : key);
        props.onLoad?.(event);
        synchronizeAnimation();
      }}
    />
  );
}

// The pending strip and the real recycler cell are different native views.
// Give both the same decoded still across the handoff, without another fetch.
const FeedPhoto =
  Platform.OS === "android" &&
  requireOptionalNativeModule<{ directPhoto?: boolean }>("FeedRenderer")
    ?.directPhoto
    ? requireNativeView<ViewProps & { photo: ImageRef }>(
        "FeedRenderer",
        "FeedPhotoView"
      )
    : null;
// A source adapter may rebuild the attachment while accepting a post.
// Keep at most one preview window plus the last handoff across all feeds.
const preparedPhotos = new Map<string, ImageRef>();
const photoHeaders = { Accept: "image/avif,image/webp,image/*" };

function useArrivalPhoto(media: FeedMedia, uri: string, pixelWidth: number) {
  const feed = useContext(FeedMediaScope);
  const pending = feed?.startsWith("pending:") === true;
  const scope = pending ? feed.slice("pending:".length) : feed;
  const prepare =
    Platform.OS === "android" &&
    pending &&
    !!scope &&
    imageCachePolicy(uri, isGifMedia(media)) === "memory-disk";
  const key =
    scope && Platform.OS === "android" && !isGifMedia(media)
      ? JSON.stringify([scope, media.id, uri])
      : null;
  // Undefined keeps the pending placeholder. Null uses ordinary Expo loading.
  const [image, setImage] = useRecyclingState<ImageRef | null | undefined>(
    () => (key && preparedPhotos.get(key)) || (prepare ? undefined : null),
    [key, feed, prepare]
  );
  useEffect(() => {
    if (!prepare || !key) {
      return;
    }
    if (image) {
      preparedPhotos.delete(key);
      preparedPhotos.set(key, image);
      if (preparedPhotos.size > 4) {
        const oldest = preparedPhotos.keys().next();
        if (!oldest.done) {
          preparedPhotos.delete(oldest.value);
        }
      }
      return () => {
        // FlashList can mount the receiving cell in a subsequent layout pass.
        setTimeout(() => {
          if (preparedPhotos.get(key) === image) {
            preparedPhotos.delete(key);
          }
        }, 750);
      };
    }
    if (image === null) {
      return;
    }
    let active = true;
    const width = Math.min(1280, Math.max(1, Math.round(pixelWidth)));
    void (async () => {
      try {
        const decoded = await Image.loadAsync(
          { uri, headers: photoHeaders },
          { maxWidth: width, maxHeight: 1600 }
        );
        if (active) {
          setImage(decoded.isAnimated ? null : decoded, true);
        }
      } catch {
        if (active) {
          setImage(null, true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [image, key, pixelWidth, prepare, setImage, uri]);
  return image;
}

function SingleImage({
  apiBase,
  index = 0,
  media,
  onPressMedia,
}: {
  apiBase: string;
  index?: number;
  media: FeedMedia;
  onPressMedia?: (index: number) => void;
}) {
  const viewport = useWindowDimensions();
  const pixelWidth = feedImagePixelWidth(viewport);
  const preview = feedPreviewImageUrl(apiBase, media, pixelWidth);
  const [retryOriginal, setRetryOriginal] = useRecyclingState(false, [
    preview,
    media.id,
  ]);
  const imageUri = retryOriginal ? media.id : preview;
  const photo = useArrivalPhoto(media, imageUri, pixelWidth);
  const source =
    photo === null ? { headers: photoHeaders, uri: imageUri } : photo;
  const dimensionsKey = mediaDimensionsKey(apiBase, media.id);
  const ratio = usePreviewRatio(media, dimensionsKey, 4 / 3);
  const [failed, setFailed] = useRecyclingState(false, [imageUri]);
  // Portraits pin left at natural proportions (web w-fit); squares count as
  // portrait, like web's h >= w rule. Both cap at the feed max height. The
  // frame matches the skeleton while a cold image loads.
  const portrait = ratio <= 1;
  const { isDark, theme } = useAppTheme();
  const photoStyle = portrait
    ? [styles.singlePortrait, { aspectRatio: ratio }]
    : [styles.single, { aspectRatio: ratio }];
  const frame = (
    <View
      style={[
        styles.singleWrap,
        {
          backgroundColor: theme.dividerLine,
          boxShadow: isDark ? FRAME_SHADOWS_DARK : FRAME_SHADOWS,
        },
        portrait && styles.singleLeft,
      ]}
    >
      {FeedPhoto && photo && !failed ? (
        <FeedPhoto
          accessible
          accessibilityRole="image"
          accessibilityLabel={media.altText ?? "Post image"}
          photo={photo}
          style={photoStyle}
        />
      ) : (
        <ActivityFeedImage
          accessibilityLabel={media.altText ?? "Post image"}
          cachePolicy={imageCachePolicy(imageUri, isGifMedia(media))}
          contentFit="contain"
          placeholder={media.blurDataUrl ?? undefined}
          placeholderContentFit="contain"
          recyclingKey={media.id}
          transition={200}
          onError={() => {
            if (
              !retryOriginal &&
              preview !== mediaImageUrl(apiBase, media, pixelWidth)
            ) {
              setRetryOriginal(true, true);
            } else {
              setFailed(true, true);
            }
          }}
          onLoad={(event) => {
            if (!failed && !(media.width && media.height)) {
              rememberMediaDimensions(dimensionsKey, {
                height: event.source.height,
                width: event.source.width,
              });
            }
          }}
          source={failed ? noMediaImage : source}
          style={photoStyle}
        />
      )}
      <AiGeneratedBadge media={media} />
    </View>
  );
  if (!onPressMedia) {
    return (
      <MediaHold
        media={media}
        style={portrait ? { alignSelf: "flex-start" } : undefined}
      >
        {frame}
      </MediaHold>
    );
  }
  return (
    <MediaHold
      media={media}
      style={portrait ? { alignSelf: "flex-start" } : undefined}
    >
      <Pressable
        accessibilityLabel={media.altText ?? "Open post media"}
        accessibilityRole="link"
        onPress={(event) => {
          event.stopPropagation();
          if (!useMediaPreviewStore.getState().request) {
            onPressMedia(index);
          }
        }}
        style={({ pressed }) => [pressed && styles.mediaTilePressed]}
      >
        {frame}
      </Pressable>
    </MediaHold>
  );
}

function GridImage({
  apiBase,
  index = 0,
  media,
  onPressMedia,
}: {
  apiBase: string;
  index?: number;
  media: FeedMedia;
  onPressMedia?: (index: number) => void;
}) {
  const preview = mediaGridImageUrl(apiBase, media);
  const [retryOriginal, setRetryOriginal] = useRecyclingState(false, [
    preview,
    media.id,
  ]);
  const imageUri = retryOriginal ? media.id : preview;
  const [failed, setFailed] = useRecyclingState(false, [imageUri]);
  const { isDark, theme } = useAppTheme();
  const frameStyle = [
    styles.gridTileWrap,
    {
      backgroundColor: theme.dividerLine,
      boxShadow: isDark ? FRAME_SHADOWS_DARK : FRAME_SHADOWS,
    },
  ];
  const content = (
    <>
      <ActivityFeedImage
        accessibilityLabel={media.altText ?? "Post image"}
        cachePolicy={imageCachePolicy(imageUri, isGifMedia(media))}
        contentFit="cover"
        placeholder={media.blurDataUrl ?? undefined}
        placeholderContentFit="cover"
        recyclingKey={media.id}
        transition={200}
        onError={() => {
          if (
            !retryOriginal &&
            media.id.startsWith("https://") &&
            preview !== media.id
          ) {
            setRetryOriginal(true, true);
          } else {
            setFailed(true, true);
          }
        }}
        source={failed ? noMediaImage : { uri: imageUri }}
        style={styles.gridTileImage}
      />
      <AiGeneratedBadge media={media} />
    </>
  );
  if (!onPressMedia) {
    return (
      <MediaHold media={media} style={frameStyle}>
        {content}
      </MediaHold>
    );
  }
  return (
    <MediaHold media={media} style={frameStyle}>
      <Pressable
        accessibilityLabel={media.altText ?? "Open post media"}
        accessibilityRole="link"
        onPress={(event) => {
          event.stopPropagation();
          if (!useMediaPreviewStore.getState().request) {
            onPressMedia(index);
          }
        }}
        style={({ pressed }) => [
          styles.tileFill,
          pressed && styles.mediaTilePressed,
        ]}
      >
        {content}
      </Pressable>
    </MediaHold>
  );
}

function formatMediaTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "0:00";
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

// Web VideoPreview's pills: the dark 3D mute/time surfaces, the orange
// top-right play badge (with the dark-orange ring) and the bottom-right
// play/pause toggle (no ring, deeper drop).
const DARK_PILL_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.15), inset 0 1px 2px rgba(255, 255, 255, 0.18), 0 2px 6px rgba(0, 0, 0, 0.35)";
const PLAY_BADGE_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(170, 60, 0, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.12)";
const PLAY_TOGGLE_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.25)";

// Web's `shadow-xs` on single/grid media frames.
const FRAME_SHADOWS = "0 1px 2px rgba(0, 0, 0, 0.05)";
const FRAME_SHADOWS_DARK = "0 1px 2px rgba(0, 0, 0, 0.25)";

// Web's poster reveal: opacity over 500ms on cubic-bezier(0.16, 1, 0.3, 1);
// the top-right badge follows the CSS default `ease` over 300ms.
const POSTER_FADE = Easing.bezier(0.16, 1, 0.3, 1);
const CSS_EASE = Easing.bezier(0.25, 0.1, 0.25, 1);

// Animates one value toward 1 while `on`, back to 0 when not.
function useFade(on: boolean, duration: number, easing: (t: number) => number) {
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [value] = useState(() => new Animated.Value(on ? 1 : 0));
  useEffect(() => {
    const fade = Animated.timing(value, {
      duration,
      easing,
      toValue: on ? 1 : 0,
      useNativeDriver: true,
    });
    fade.start();
    return () => {
      fade.stop();
    };
  }, [duration, easing, on, value]);
  return value;
}

const VIDEO_BUFFER_OPTIONS = {
  maxBufferBytes: 8 * 1024 * 1024,
  minBufferForPlayback: 1.5,
  preferredForwardBufferDuration: 8,
};

// Mounts the native expo-video player only while a tile actually needs a
// decoder, so off-screen and idle poster rows never allocate ExoPlayer objects.
function VideoTilePlayer({
  apiBase,
  clock,
  dimensionsKey,
  endedRef,
  isMuted,
  loadedDurationRef,
  loadedPlayerRef,
  media,
  observationPost,
  onDuration,
  onFirstFrame,
  onHasPlayed,
  onPlayingChange,
  onStatusChange,
  onStepChange,
  playerRef,
  postId,
  shouldPlay,
  step,
  tile,
  visible,
}: {
  apiBase: string;
  clock: PlaybackClock;
  dimensionsKey: string;
  endedRef: RefObject<boolean>;
  isMuted: boolean;
  loadedDurationRef: RefObject<number | null>;
  loadedPlayerRef: RefObject<VideoPlayer | null>;
  media: FeedMedia;
  observationPost?: FeedPost;
  onDuration: (duration: number) => void;
  onFirstFrame: () => void;
  onHasPlayed: () => void;
  onPlayingChange: (playing: boolean) => void;
  onStatusChange: (status: VideoPlayerStatus) => void;
  onStepChange: (step: VideoSourceStep) => void;
  playerRef: RefObject<VideoPlayer | null>;
  postId: string;
  shouldPlay: boolean;
  step: VideoSourceStep;
  tile?: boolean;
  visible: boolean;
}) {
  const player = useVideoPlayer(
    mediaVideoSource(apiBase, media, step),
    (created) => {
      // oxlint-disable-next-line react/immutability -- muting is expo-video's documented player API; no setter exists
      created.muted = useVideoMuteStore.getState().isMuted;
      // oxlint-disable-next-line react/immutability -- configure the native buffer as one object
      created.bufferOptions = VIDEO_BUFFER_OPTIONS;
      // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
      created.timeUpdateEventInterval = 0.25;
    }
  );
  const observedPost = useContext(MediaPostContext);
  useNetworkPlayback(observationPost ?? observedPost, player, visible);

  useEffect(() => {
    playerRef.current = player;
    onPlayingChange(player.playing);
    onStatusChange(player.status);
    return () => {
      if (playerRef.current === player) {
        playerRef.current = null;
      }
      if (loadedPlayerRef.current === player) {
        loadedPlayerRef.current = null;
      }
    };
  }, [loadedPlayerRef, onPlayingChange, onStatusChange, player, playerRef]);

  useEventListener(player, "statusChange", (event) => {
    if (event.status === "error") {
      const next = nextVideoSource(media, step);
      if (next) {
        onStepChange(next);
      }
    }
    onStatusChange(event.status);
  });

  useEventListener(player, "timeUpdate", (event) => {
    // A newly mounted decoder emits zero before sourceLoad. Only the visible,
    // loaded player owns this clock while the viewer is away.
    if (visible && loadedPlayerRef.current === player && !endedRef.current) {
      clock.set(event.currentTime);
    }
  });

  useEventListener(player, "sourceLoad", (event) => {
    const track = event.availableVideoTracks.find(
      (entry) => entry.size.width > 0 && entry.size.height > 0
    );
    if (track && !(media.width && media.height)) {
      rememberMediaDimensions(dimensionsKey, track.size);
    }
    const nextDuration = event.duration > 0 ? event.duration : null;
    loadedDurationRef.current = nextDuration;
    if (nextDuration !== null) {
      onDuration(nextDuration);
    }
    loadedPlayerRef.current = player;
    const returned = videoHandoff.takeBack(postId, media.id);
    const start = resumeSeconds(returned ?? clock.get(), event.duration);
    clock.set(start);
    if (start > 0) {
      // oxlint-disable-next-line react/immutability -- restore the playhead through expo-video's documented seek property
      player.currentTime = start;
    }
  });

  useEventListener(player, "playToEnd", () => {
    endedRef.current = true;
    clock.set(0);
  });

  useEventListener(player, "playingChange", (payload) => {
    onPlayingChange(payload.isPlaying);
    if (payload.isPlaying) {
      endedRef.current = false;
      onHasPlayed();
    }
  });

  useEffect(() => {
    // oxlint-disable-next-line react/immutability -- muting is expo-video's documented player API; no setter exists
    player.muted = isMuted;
  }, [isMuted, player]);

  useEffect(() => {
    if (shouldPlay) {
      if (endedRef.current) {
        endedRef.current = false;
        player.replay();
      } else {
        player.play();
      }
    } else {
      player.pause();
    }
  }, [endedRef, player, shouldPlay]);

  return (
    <VideoView
      contentFit={tile ? "cover" : "contain"}
      nativeControls={false}
      onFirstFrameRender={onFirstFrame}
      player={player}
      pointerEvents="none"
      style={styles.fill}
      surfaceType="textureView"
    />
  );
}

// 1:1 port of web's feed VideoPreview (media-previews.tsx). The native
// player chrome is off: the tile is the poster that cross-fades into the
// playing video, the orange play badge top-right until playback shows, the
// dark 3D mute pill bottom-left, the orange play/pause toggle bottom-right
// with the time pill above it, the AI badge above the mute pill, timed
// captions, and the soft bottom scrim. Mute is the shared session
// preference. Tapping the video opens its gallery on every network. A tile
// without a navigation target falls back to inline playback.
export function VideoTile({
  apiBase,
  autoPlayEnabled,
  exclusiveAutoplay = false,
  observationPost,
  media,
  onPressPreview,
  postId,
  tile,
}: {
  apiBase: string;
  // Only a lone video autoplays in the viewport.
  autoPlayEnabled?: boolean;
  // Explore releases the previous decoder as soon as another preview owns playback.
  exclusiveAutoplay?: boolean;
  observationPost?: FeedPost;
  media: FeedMedia;
  onPressPreview?: () => void;
  postId: string;
  // Inside a grid cell the tile forces the frame; a lone video keeps its
  // natural aspect and the larger feed radius, like web's single preview.
  tile?: boolean;
}) {
  const { isDark } = useAppTheme();
  const viewport = useWindowDimensions();
  const [availableWidth, setAvailableWidth] = useState(viewport.width - 32);
  const dimensionsKey = mediaDimensionsKey(apiBase, media.id);
  const videoRatio = usePreviewRatio(media, dimensionsKey, 16 / 9);
  const isMuted = useVideoMuteStore((state) => state.isMuted);
  // Shared captions preference, toggled from the post's More menu.
  const showCaptions = useVideoCaptionsStore((state) => state.showCaptions);
  const setMuted = useVideoMuteStore((state) => state.setMuted);
  const { autoplayOwner, visible } = useMediaActivity(postId, true);
  const [engaged, setEngaged] = useState(false);
  const [hasPlayed, setHasPlayed] = useState(false);
  const prepareVideo =
    visible &&
    (!exclusiveAutoplay || autoplayOwner) &&
    ((autoPlayEnabled === true && autoplayOwner) || engaged || hasPlayed);
  const [step, setStep] = useRecyclingState<VideoSourceStep>("primary", [
    dimensionsKey,
  ]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [videoStatus, setVideoStatus] = useState<VideoPlayerStatus>("idle");
  const [duration, setDuration] = useRecyclingState(0, [dimensionsKey]);
  const [posterFailed, setPosterFailed] = useRecyclingState(false, [
    dimensionsKey,
  ]);
  // Web's isVideoActive: set once frames are actually on screen while
  // playing, and kept through a pause so the paused frame stays visible.
  const [firstFrame, setFirstFrame] = useState(false);
  // Web shows the pills on hover; a grid tile shows them once started.
  const [fetchedCues, setFetchedCues] = useState<TranscriptCue[]>([]);
  // A manual pause holds while the post stays in the viewport; leaving the
  // viewport clears it, so scrolling back resumes autoplay.
  const [manuallyPaused, setManuallyPaused] = useRecyclingState(false, [
    postId,
    dimensionsKey,
  ]);
  const endedRef = useRef(false);
  const [clock] = useRecyclingState(
    () => createPlaybackClock(),
    [postId, dimensionsKey]
  );
  const playerRef = useRef<VideoPlayer | null>(null);
  const loadedPlayerRef = useRef<VideoPlayer | null>(null);
  const loadedDurationRef = useRef<number | null>(null);

  const remoteHls = media.hasHls && media.id.startsWith("https://");
  const posterUri = posterFailed ? null : videoPosterUrl(apiBase, media);
  const missingPoster = posterUri === null;
  const isVideoActive =
    prepareVideo && firstFrame && hasPlayed && videoStatus !== "error";
  const controlsVisible = autoPlayEnabled === true || engaged;
  const shouldPlay =
    prepareVideo &&
    !manuallyPaused &&
    ((autoPlayEnabled === true && autoplayOwner) || engaged);

  const handleFirstFrame = useCallback(() => setFirstFrame(true), []);
  const handleHasPlayed = useCallback(() => setHasPlayed(true), []);

  useEffect(() => {
    if (autoPlayEnabled === true && !autoplayOwner) {
      // oxlint-disable-next-line react/set-state-in-effect -- ownership comes from the external viewport store; clear manual playback on handoff
      setEngaged(false);
    }
  }, [autoPlayEnabled, autoplayOwner]);

  // Leaving the viewport, backgrounding, or opening a preview unmounts the
  // child player so its native decoder and buffers release immediately.
  useEffect(() => {
    if (!visible || (exclusiveAutoplay && !autoplayOwner)) {
      setManuallyPaused(false);
      // oxlint-disable-next-line react/set-state-in-effect -- reset the frame latch when the external viewport releases this native source
      setFirstFrame(false);
      setHasPlayed(false);
      setEngaged(false);
      setIsPlaying(false);
      setVideoStatus("idle");
    }
  }, [autoplayOwner, exclusiveAutoplay, visible, setManuallyPaused]);

  // Web fetches the WebVTT track once the preview is live; an empty track
  // falls back to spreading the transcript across the clip.
  const wantsCaptions = showCaptions && prepareVideo;
  useEffect(() => {
    if (
      media.id.startsWith("https://") ||
      !wantsCaptions ||
      fetchedCues.length > 0
    ) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const vtt = await fetchCaptionsVtt(media.id, {
          apiBase,
          cookie: await authClient.getCookie(),
        });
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
              loadedDurationRef.current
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
  }, [apiBase, fetchedCues.length, media.id, media.transcript, wantsCaptions]);

  const directCues = useMemo(
    () => cuesFromTranscript(media.transcript),
    [media.transcript]
  );
  const cues = fetchedCues.length > 0 ? fetchedCues : directCues;
  const posterOpacity = useFade(!isVideoActive, 500, POSTER_FADE);
  const badgeOpacity = useFade(!isVideoActive, 300, CSS_EASE);
  const controlsOpacity = useFade(controlsVisible, 200, CSS_EASE);

  const togglePlayback = () => {
    if (exclusiveAutoplay && visible && !autoplayOwner) {
      setAutoplayPostId(postId);
    }
    setEngaged(true);
    const activePlayer = playerRef.current;
    if (!prepareVideo || !activePlayer) {
      // The next render mounts the player and starts playback.
      setManuallyPaused(false);
      return;
    }
    if (activePlayer.playing) {
      setManuallyPaused(true);
      activePlayer.pause();
      return;
    }
    setManuallyPaused(false);
    if (endedRef.current) {
      endedRef.current = false;
      activePlayer.replay();
      return;
    }
    activePlayer.play();
  };

  const toggleMute = () => {
    setEngaged(true);
    setMuted(!isMuted);
  };

  const videoRadius = tile ? 8 : 12;
  const videoFrameStyle: ViewStyle = tile
    ? styles.tileFill
    : {
        alignSelf: "flex-start",
        ...fitPreviewFrame(availableWidth, videoRatio),
      };
  const wrapFrame = (content: ReactNode) =>
    tile ? (
      content
    ) : (
      <View
        onLayout={(event) => setAvailableWidth(event.nativeEvent.layout.width)}
        style={{ width: "100%" }}
      >
        {content}
      </View>
    );
  const frameStyle = [
    styles.videoFrame,
    {
      borderRadius: videoRadius,
      boxShadow: isDark ? FRAME_SHADOWS_DARK : FRAME_SHADOWS,
    },
    videoFrameStyle,
  ];

  const openVideo = () => {
    if (useMediaPreviewStore.getState().request) {
      return;
    }
    if (!onPressPreview) {
      togglePlayback();
      return;
    }
    const activePlayer = loadedPlayerRef.current;
    if (prepareVideo && activePlayer && !endedRef.current) {
      clock.set(resumeSeconds(activePlayer.currentTime, activePlayer.duration));
    }
    // The departing decoder can still send its final ticks during navigation.
    videoHandoff.offer(postId, media.id, createPlaybackClock(clock.get()));
    onPressPreview();
  };

  const playbackLabel = isPlaying ? "Pause video" : "Play video";
  const previewLabel = onPressPreview ? "Open video" : playbackLabel;
  return wrapFrame(
    <MediaHold media={media} style={frameStyle}>
      {prepareVideo ? (
        <VideoTilePlayer
          apiBase={apiBase}
          clock={clock}
          dimensionsKey={dimensionsKey}
          endedRef={endedRef}
          isMuted={isMuted}
          loadedDurationRef={loadedDurationRef}
          loadedPlayerRef={loadedPlayerRef}
          media={media}
          observationPost={observationPost}
          onDuration={setDuration}
          onFirstFrame={handleFirstFrame}
          onHasPlayed={handleHasPlayed}
          onPlayingChange={setIsPlaying}
          onStatusChange={setVideoStatus}
          onStepChange={setStep}
          playerRef={playerRef}
          postId={postId}
          shouldPlay={shouldPlay}
          step={step}
          tile={tile}
          visible={visible}
        />
      ) : null}
      <Animated.View
        pointerEvents="none"
        style={[styles.fill, { opacity: posterOpacity }]}
      >
        <Image
          accessibilityLabel={
            missingPoster && videoStatus === "error" ? "Video unavailable" : ""
          }
          cachePolicy={missingPoster ? "none" : imageCachePolicy(posterUri)}
          contentFit="cover"
          placeholder={media.blurDataUrl ?? undefined}
          placeholderContentFit="cover"
          recyclingKey={`poster-${media.id}`}
          transition={Platform.OS === "android" ? 0 : 200}
          onLoad={(event) => {
            if (!missingPoster && !(media.width && media.height)) {
              rememberMediaDimensions(dimensionsKey, {
                width: event.source.width,
                height: event.source.height,
              });
            }
          }}
          onError={() => setPosterFailed(true)}
          source={missingPoster ? noMediaImage : { uri: posterUri }}
          style={styles.fill}
        />
      </Animated.View>
      <LinearGradient
        colors={["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0.2)"]}
        end={{ x: 0.5, y: 1 }}
        locations={[0, 0.5, 1]}
        pointerEvents="none"
        start={{ x: 0.5, y: 0 }}
        style={styles.fill}
      />
      <Pressable
        accessibilityLabel={
          media.altText ? `${previewLabel}, ${media.altText}` : previewLabel
        }
        accessibilityRole={onPressPreview ? "link" : "button"}
        onPress={(event) => {
          event.stopPropagation();
          openVideo();
        }}
        style={styles.fill}
      />
      <Animated.View
        pointerEvents="none"
        style={[styles.playBadge, { opacity: badgeOpacity }]}
      >
        <Gradient3D
          colors={["#ff9500", "#e65500"]}
          shadows={PLAY_BADGE_SHADOWS}
          style={styles.pillCircle}
        >
          <Play
            color="#ffffff"
            fill="#ffffff"
            size={14}
            style={styles.playNudge}
          />
        </Gradient3D>
      </Animated.View>
      <Animated.View
        pointerEvents={controlsVisible ? "box-none" : "none"}
        style={[styles.fill, { opacity: controlsOpacity }]}
      >
        <Pressable
          accessibilityLabel={isMuted ? "Unmute" : "Mute"}
          accessibilityRole="button"
          hitSlop={6}
          onPress={(event) => {
            event.stopPropagation();
            toggleMute();
          }}
          style={({ pressed }) => [
            styles.mutePill,
            pressed && styles.pressedNudge,
          ]}
        >
          <Gradient3D
            colors={["#3a3f4a", "#23262e"]}
            shadows={DARK_PILL_SHADOWS}
            style={styles.muteGradient}
          >
            {isMuted ? (
              <VolumeX color="#ffffff" size={14} />
            ) : (
              <Volume2 color="#ffffff" size={14} />
            )}
            <Text style={styles.muteLabel}>{isMuted ? "Muted" : "Sound"}</Text>
          </Gradient3D>
        </Pressable>
        <Pressable
          accessibilityLabel={isPlaying ? "Pause" : "Play"}
          accessibilityRole="button"
          hitSlop={6}
          onPress={(event) => {
            event.stopPropagation();
            togglePlayback();
          }}
          style={({ pressed }) => [
            styles.playToggle,
            pressed && styles.pressedNudge,
          ]}
        >
          <Gradient3D
            colors={["#ff9500", "#e65500"]}
            shadows={PLAY_TOGGLE_SHADOWS}
            style={styles.pillCircle}
          >
            {isPlaying ? (
              <Pause color="#ffffff" size={14} />
            ) : (
              <Play color="#ffffff" size={14} style={styles.playNudge} />
            )}
          </Gradient3D>
        </Pressable>
        {remoteHls && onPressPreview ? (
          <Pressable
            accessibilityLabel="Open video in gallery"
            accessibilityRole="button"
            hitSlop={6}
            onPress={(event) => {
              event.stopPropagation();
              openVideo();
            }}
            style={styles.playBadge}
          >
            <Gradient3D
              colors={["#3a3f4a", "#23262e"]}
              shadows={DARK_PILL_SHADOWS}
              style={styles.pillCircle}
            >
              <Maximize2 color="#ffffff" size={14} />
            </Gradient3D>
          </Pressable>
        ) : null}
        <VideoTimePill clock={clock} duration={duration} />
      </Animated.View>
      <AiGeneratedBadge bottom={44} media={media} />
      <VideoCaptions
        clock={clock}
        compact={tile}
        cues={cues}
        enabled={showCaptions && (isVideoActive || isPlaying || engaged)}
      />
    </MediaHold>
  );
}

// Clock ticks stay inside the clock/caption leaves. The video surface, shadows,
// poster and buttons do not rerender four times a second during playback.
function VideoTimePill({
  clock,
  duration,
}: {
  clock: PlaybackClock;
  duration: number;
}) {
  const seconds = useSyncExternalStore(
    clock.subscribe,
    () => Math.floor(clock.get()),
    () => Math.floor(clock.get())
  );
  return (
    <View pointerEvents="none" style={styles.timePill}>
      <Gradient3D
        colors={["#3a3f4a", "#23262e"]}
        radius={6}
        shadows={DARK_PILL_SHADOWS}
        style={styles.timeGradient}
      >
        <Text style={styles.timeText}>
          {formatMediaTime(seconds)} / {formatMediaTime(duration)}
        </Text>
      </Gradient3D>
    </View>
  );
}

function VideoCaptions({
  clock,
  compact = false,
  cues,
  enabled,
}: {
  clock: PlaybackClock;
  compact?: boolean;
  cues: TranscriptCue[];
  enabled: boolean;
}) {
  const currentTime = useSyncExternalStore(
    clock.subscribe,
    clock.get,
    clock.get
  );
  const text = enabled
    ? (findActiveCue(cues, currentTime)?.text ?? null)
    : null;
  if (!text) {
    return null;
  }
  return (
    <View
      pointerEvents="none"
      style={[styles.captionRow, compact && styles.compactCaptionRow]}
    >
      <View style={styles.captionBox}>
        <Text numberOfLines={2} style={styles.captionText}>
          {text}
        </Text>
      </View>
    </View>
  );
}

// Web's `apple-panel` on hsl(var(--background-alt)): the audio row and the
// explicit-media gate panel.
const APPLE_PANEL_LIGHT = {
  background: "#f3f4f6",
  border: "rgba(0, 0, 0, 0.12)",
  shadows: APPLE_PANEL_SHADOWS,
} as const;
const APPLE_PANEL_DARK = {
  background: "#171717",
  border: "rgba(255, 255, 255, 0.12)",
  shadows: APPLE_PANEL_SHADOWS_DARK,
} as const;

// The audio play button's inline web shadow (dark-orange ring, soft drop).
const AUDIO_PLAY_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(170, 60, 0, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.12)";

const WAVE_PLAYED = ["#ff9500", "#e65500"] as const;
// `brightness-125` on the bar under the playhead.
const WAVE_CURRENT = ["#ffba00", "#ff6a00"] as const;
const WAVE_UNPLAYED = "rgba(113, 113, 122, 0.3)";

// Peaks shaped once per media id for the session, like web's waveformCache.
const waveformCache = new Map<string, number[]>();
const waveDurationCache = new Map<string, number>();

// Per-bar keyframe tables are the same for every row, so build them once.
const EQ_TABLES = Array.from({ length: EQ_BAR_COUNT }, (_, index) =>
  eqBarInterpolation(index)
);

// 1:1 port of web's AudioPreview: orange 3D play button, file name with the
// elapsed / total clock, and the 80-bar waveform that doubles as the seek
// bar. While the waveform loads every bar is orange and bouncing; once it
// lands, played bars are orange and bounce only while playing, the bar under
// the playhead brightens, unplayed bars sit grey. Tapping the waveform seeks
// (and starts a paused track); the finished track resets to 0:00.
export function AudioRow({
  apiBase,
  media,
}: {
  apiBase: string;
  media: FeedMedia;
}) {
  const { isDark, theme } = useAppTheme();
  const { visible } = useMediaActivity();
  const player = useAudioPlayer(
    visible ? mediaAudioUrl(apiBase, media.id) : null,
    {
      updateInterval: 250,
    }
  );
  // Real-time status must come from useAudioPlayerStatus: reading the player
  // fields directly never re-renders.
  const status = useAudioPlayerStatus(player);
  useEffect(() => {
    if (!visible) {
      player.pause();
    }
  }, [player, visible]);
  const [trackWidth, setTrackWidth] = useState(0);
  const [waveform, setWaveform] = useState<number[] | null>(
    () => waveformCache.get(media.id) ?? null
  );
  const [peaksDuration, setPeaksDuration] = useState(
    () => waveDurationCache.get(media.id) ?? 0
  );

  // Web decodes the file for its bars; native reads the pipeline's peaks.
  // A missing or broken derivative settles on the fallback profile.
  useEffect(() => {
    if (waveformCache.has(media.id)) {
      return;
    }
    let cancelled = false;
    void (async () => {
      let shaped: number[] = EQ_FALLBACK_HEIGHTS;
      try {
        const peaks = await fetchWavePeaks(media.id, {
          apiBase,
          cookie: await authClient.getCookie(),
        });
        if (peaks) {
          shaped = shapeWaveform(peaks.peaks);
          if (peaks.durationMs) {
            waveDurationCache.set(media.id, peaks.durationMs / 1000);
            if (!cancelled) {
              setPeaksDuration(peaks.durationMs / 1000);
            }
          }
        }
      } catch {
        // Fall through to the fallback profile.
      }
      waveformCache.set(media.id, shaped);
      if (!cancelled) {
        setWaveform(shaped);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase, media.id]);

  const { playing } = status;
  const duration = status.duration > 0 ? status.duration : peaksDuration;
  // Web resets the clock to 0:00 onEnded; the latched finish flag drives
  // the same display until the next play.
  const finished =
    status.didJustFinish ||
    (duration > 0 && !playing && status.currentTime >= duration - 0.25);
  const currentTime = finished ? 0 : status.currentTime;

  const isWaveformLoading = waveform === null;
  const animating = visible && (isWaveformLoading || playing);

  // asm-eq: one looping 0..1 driver over the 0.8s period; every bar maps it
  // through its own phase-shifted keyframe table (web's -index * 0.04s
  // delays), so the row runs as 80 independent bounces on one native loop.
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [eqCycle] = useState(() => new Animated.Value(0));
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (reduceMotion) {
      return;
    }
    if (!animating) {
      return;
    }
    const loop = Animated.loop(
      Animated.timing(eqCycle, {
        duration: EQ_PERIOD_MS,
        easing: Easing.linear,
        toValue: 1,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => {
      loop.stop();
      eqCycle.setValue(0);
    };
  }, [reduceMotion, animating, eqCycle]);
  const barScales = useMemo(
    () => EQ_TABLES.map((table) => eqCycle.interpolate(table)),
    [eqCycle]
  );

  const toggle = () => {
    if (player.playing) {
      player.pause();
      return;
    }
    // Restart finished tracks like web's onEnded reset.
    if (finished) {
      void player.seekTo(0);
    }
    player.play();
  };

  const seekTo = (seconds: number, startIfPaused: boolean) => {
    const effective =
      Number.isFinite(player.duration) && player.duration > 0
        ? player.duration
        : duration;
    if (effective <= 0) {
      return;
    }
    void player.seekTo(Math.min(effective, Math.max(0, seconds)));
    // Seeking a paused track starts it, like web's waveform seek.
    if (startIfPaused && !player.playing) {
      player.play();
    }
  };

  const seekToX = (x: number) => {
    if (trackWidth <= 0) {
      return;
    }
    const effective =
      Number.isFinite(player.duration) && player.duration > 0
        ? player.duration
        : duration;
    seekTo(Math.min(1, Math.max(0, x / trackWidth)) * effective, true);
  };

  const progressFraction =
    duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;
  const bars = waveform ?? EQ_FALLBACK_HEIGHTS;
  const playedUntilBar = Math.floor(progressFraction * bars.length);
  const panel = isDark ? APPLE_PANEL_DARK : APPLE_PANEL_LIGHT;

  return (
    <View
      style={[
        styles.audioPanel,
        {
          backgroundColor: panel.background,
          borderColor: panel.border,
          boxShadow: panel.shadows,
        },
      ]}
    >
      <AiGeneratedBadge inline media={media} />
      <View style={styles.audioTop}>
        <Pressable
          accessibilityLabel={playing ? "Pause audio" : "Play audio"}
          accessibilityRole="button"
          onPress={toggle}
        >
          {({ pressed }) => (
            <Gradient3D
              colors={["#ff9500", "#e65500"]}
              shadows={AUDIO_PLAY_SHADOWS}
              style={[styles.audioPlay, pressed && styles.pressedNudge]}
            >
              {playing ? (
                <Pause color="#ffffff" fill="#ffffff" size={20} />
              ) : (
                <Play
                  color="#ffffff"
                  fill="#ffffff"
                  size={20}
                  style={styles.playNudge}
                />
              )}
            </Gradient3D>
          )}
        </Pressable>
        <View style={styles.audioMeta}>
          <View style={styles.audioHead}>
            <Text
              numberOfLines={1}
              style={[styles.audioName, { color: theme.inputText }]}
            >
              {formatFileName(media.key)}
            </Text>
            <Text style={[styles.audioTime, { color: theme.dividerText }]}>
              {formatMediaTime(currentTime)} / {formatMediaTime(duration)}
            </Text>
          </View>
          <Pressable
            accessibilityActions={[
              { name: "increment" },
              { name: "decrement" },
            ]}
            accessibilityLabel="Audio seek bar"
            accessibilityRole="adjustable"
            accessibilityValue={{
              max: 100,
              min: 0,
              now: Math.round(progressFraction * 100),
            }}
            onAccessibilityAction={(event) => {
              // Web's ArrowLeft / ArrowRight: 5s steps, no auto-start.
              const delta =
                event.nativeEvent.actionName === "increment" ? 5 : -5;
              seekTo(player.currentTime + delta, false);
            }}
            onLayout={(event) => {
              setTrackWidth(event.nativeEvent.layout.width);
            }}
            onPress={(event) => {
              seekToX(event.nativeEvent.locationX);
            }}
            style={styles.waveform}
          >
            {/* Bars never take the touch, so locationX is always measured
                against the whole row rather than whichever bar was hit. */}
            <View pointerEvents="none" style={styles.waveBars}>
              {bars.map((height, index) => {
                const isPlayed = isWaveformLoading || index <= playedUntilBar;
                const isCurrent = playing && index === playedUntilBar;
                const bouncing = isWaveformLoading || (playing && isPlayed);
                let fill: ReactNode = (
                  <View
                    style={[
                      styles.waveFill,
                      { backgroundColor: WAVE_UNPLAYED },
                    ]}
                  />
                );
                if (isPlayed) {
                  fill = (
                    <LinearGradient
                      colors={isCurrent ? WAVE_CURRENT : WAVE_PLAYED}
                      end={{ x: 0.5, y: 1 }}
                      start={{ x: 0.5, y: 0 }}
                      style={styles.waveFill}
                    />
                  );
                }
                return (
                  <View key={index} style={styles.waveBar}>
                    <Animated.View
                      style={[
                        styles.waveBox,
                        { height: `${Math.max(0.12, height) * 100}%` },
                        bouncing && {
                          transform: [{ scaleY: barScales[index] ?? 1 }],
                        },
                      ]}
                    >
                      {fill}
                    </Animated.View>
                  </View>
                );
              })}
            </View>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function OverflowTile({
  count,
  onPress,
}: {
  count: number;
  onPress?: () => void;
}) {
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityLabel={`Show ${count} more media`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.gridTile,
        styles.overflowTile,
        { backgroundColor: theme.cardBg },
        pressed && styles.mediaTilePressed,
      ]}
    >
      <LinearGradient
        colors={["rgba(0, 0, 0, 0.55)", "rgba(0, 0, 0, 0.55)"]}
        style={styles.overflowScrim}
      />
      <Text style={styles.overflowText}>+{count} more</Text>
    </Pressable>
  );
}

// Replaces a post's/gust's content when flagged as moderated. Ports web's
// posts/content/moderated-notice.tsx props: compact collapses to a single-line
// chip for small list rows (recents, message embeds, gust row cards),
// vertical centers icon-above-text for tall media tiles, bare strips the
// frame for embedding inside an existing tile, and kind swaps the copy
// between post and gust.
export function ModeratedNotice({
  bare = false,
  compact = false,
  kind = "post",
  vertical = false,
}: {
  bare?: boolean;
  compact?: boolean;
  kind?: "gust" | "post";
  vertical?: boolean;
} = {}) {
  const { isDark, theme } = useAppTheme();
  const framed = !bare;
  if (compact) {
    return (
      <View
        accessibilityLabel={`This ${kind} seemed harmful`}
        accessibilityRole="text"
        style={[
          styles.moderatedCompact,
          framed && {
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            boxShadow: isDark
              ? "inset 0 0 0 1px rgba(255, 255, 255, 0.05), inset 0 1px 2px rgba(255, 255, 255, 0.04)"
              : "inset 0 0 0 1px rgba(255, 255, 255, 0.06), inset 0 1px 2px rgba(255, 255, 255, 0.05)",
          },
        ]}
      >
        <Image
          contentFit="contain"
          source={errorImage}
          style={styles.moderatedCompactIcon}
        />
        <Text
          numberOfLines={1}
          style={[styles.moderatedCompactTitle, { color: theme.inputText }]}
        >
          This {kind} seemed harmful
        </Text>
      </View>
    );
  }
  if (vertical) {
    return (
      <View
        style={[
          styles.moderatedVertical,
          framed && {
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            boxShadow: isDark
              ? "inset 0 0 0 1px rgba(255, 255, 255, 0.05), inset 0 1px 2px rgba(255, 255, 255, 0.04)"
              : "inset 0 0 0 1px rgba(255, 255, 255, 0.06), inset 0 1px 2px rgba(255, 255, 255, 0.05)",
          },
        ]}
      >
        <Image
          contentFit="contain"
          source={errorImage}
          style={styles.moderatedIcon}
        />
        <Text style={[styles.moderatedTitle, { color: theme.inputText }]}>
          This {kind} seemed harmful
        </Text>
        <Text
          style={[
            styles.moderatedBody,
            styles.moderatedBodyCenter,
            { color: theme.dividerText },
          ]}
        >
          Tucked away to keep the feed a good place.
        </Text>
      </View>
    );
  }
  return (
    <View
      style={[
        styles.moderated,
        framed && {
          backgroundColor: theme.cardBg,
          borderColor: theme.cardBorder,
          boxShadow: isDark
            ? "inset 0 0 0 1px rgba(255, 255, 255, 0.05), inset 0 1px 2px rgba(255, 255, 255, 0.04)"
            : "inset 0 0 0 1px rgba(255, 255, 255, 0.06), inset 0 1px 2px rgba(255, 255, 255, 0.05)",
        },
      ]}
    >
      <Image
        contentFit="contain"
        source={errorImage}
        style={styles.moderatedIcon}
      />
      <View style={styles.moderatedContent}>
        <Text style={[styles.moderatedTitle, { color: theme.inputText }]}>
          This {kind} seemed harmful
        </Text>
        <Text style={[styles.moderatedBody, { color: theme.dividerText }]}>
          So it&apos;s been tucked away to keep the feed a good place. No harm
          meant, and everyone&apos;s welcome back.
        </Text>
      </View>
    </View>
  );
}

// Dismissed explicit gates, shared per post like web's revealKey store: one
// Continue covers every surface rendering the same post for the session.
const revealedExplicitIds = new Set<string>();

export function isExplicitRevealed(revealKey: string): boolean {
  return revealedExplicitIds.has(revealKey);
}

export function markExplicitRevealed(revealKey: string): void {
  revealedExplicitIds.add(revealKey);
}

// Android's view filter blurs animated covers on API 31 and above.
// Older devices keep an opaque cover until the viewer chooses Continue.
export function explicitBlurSupported(): boolean {
  return supportsExplicitBlur(Platform.OS, Platform.Version);
}

export function ExplicitGate({
  apiBase,
  attachments,
  children,
  // Compact mode for small list-row thumbnails (recents, gust row cards,
  // message embeds): a blurred thumb with a small "Explicit" chip and a
  // tap-to-reveal, like web's compact gate, instead of the full panel.
  compact = false,
  label = "This post has explicit media.",
  onReveal,
  revealKey,
}: {
  apiBase: string;
  attachments: FeedMedia[];
  children: ReactNode;
  compact?: boolean;
  label?: string;
  onReveal?: () => void;
  revealKey?: string;
}) {
  const { isDark, theme } = useAppTheme();
  const [revealed, setRevealed] = useRecyclingState(
    () => Boolean(revealKey && revealedExplicitIds.has(revealKey)),
    [revealKey, attachments[0]?.id]
  );
  if (revealed) {
    return children;
  }
  // Concealment, not translucency: the live gallery (players included) is
  // NOT mounted until consent - so nothing protected is legible beforehand
  // and reveal needs no refetch. The veil below only styles the cover still.
  const cover = attachments.find((media) => !isAudioMedia(media));
  const coverAspect =
    cover && cover.width && cover.height && cover.height > 0
      ? cover.width / cover.height
      : 16 / 10;
  // The gate panel is web's `apple-panel` on hsl(var(--background-alt)).
  const panel = isDark ? APPLE_PANEL_DARK : APPLE_PANEL_LIGHT;

  const handleContinue = () => {
    if (revealKey) {
      revealedExplicitIds.add(revealKey);
    }
    setRevealed(true);
    onReveal?.();
  };

  if (compact) {
    return (
      <Pressable
        accessibilityHint="Shows the hidden media"
        accessibilityLabel="Show explicit content"
        accessibilityRole="button"
        onPress={handleContinue}
        style={styles.gateCompact}
      >
        {cover ? (
          <ConcealedMediaCover apiBase={apiBase} media={cover} />
        ) : (
          <LinearGradient
            colors={["#2a2d34", "#17181c"]}
            end={{ x: 0.5, y: 1 }}
            start={{ x: 0.5, y: 0 }}
            style={styles.gateBackdrop}
          />
        )}
        <View pointerEvents="none" style={styles.gateCompactChip}>
          <Text style={styles.gateCompactText}>Explicit</Text>
        </View>
      </Pressable>
    );
  }

  return (
    <View style={[styles.gateWrap, { aspectRatio: coverAspect }]}>
      {cover ? (
        <ConcealedMediaCover apiBase={apiBase} media={cover} />
      ) : (
        <LinearGradient
          colors={["#2a2d34", "#17181c"]}
          end={{ x: 0.5, y: 1 }}
          start={{ x: 0.5, y: 0 }}
          style={styles.gateBackdrop}
        />
      )}
      <View style={styles.gateOverlay}>
        <View
          style={[
            styles.gatePanel,
            {
              backgroundColor: panel.background,
              borderColor: panel.border,
              boxShadow: panel.shadows,
            },
          ]}
        >
          <View style={styles.gateRow}>
            <Image
              accessibilityLabel=""
              contentFit="contain"
              source={nosearchImage}
              style={styles.gateArt}
            />
            <View style={styles.gateCopy}>
              <Text style={[styles.gateTitle, { color: theme.inputText }]}>
                {label}
              </Text>
              <Text style={[styles.gateBody, { color: theme.dividerText }]}>
                Do you want to continue watching?
              </Text>
            </View>
          </View>
          <View style={styles.gateAction}>
            {/* Web's `<Button variant="premium" className="rounded-full
                px-6">`: btn-3d on a 36px pill, text-sm semibold with the
                recipe's text shadow, and the :active press (deeper
                gradient, recessed lip, 1px drop). */}
            <Pressable
              accessibilityLabel="Show explicit media"
              accessibilityRole="button"
              onPress={handleContinue}
            >
              {({ pressed }) => {
                let shadows = isDark
                  ? LOGIN_BUTTON_SHADOWS
                  : LOGIN_BUTTON_SHADOWS_LIGHT;
                if (pressed) {
                  shadows = isDark
                    ? LOGIN_BUTTON_PRESSED_SHADOWS
                    : LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT;
                }
                return (
                  <Gradient3D
                    colors={
                      pressed ? ["#e65500", "#d44a00"] : ["#ff9500", "#e65500"]
                    }
                    shadows={shadows}
                    style={[styles.gateBtnFill, pressed && styles.pressedNudge]}
                  >
                    <Text style={styles.gateBtnText}>Continue</Text>
                  </Gradient3D>
                );
              }}
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

export function MediaGallery(props: GalleryProps) {
  const feedScope = useContext(FeedMediaScope);
  // Feed focus is published once by its list; only media leaves subscribe.
  // Other surfaces still follow their own native navigation focus.
  return feedScope === null ? (
    <FocusedMediaGallery {...props} />
  ) : (
    <GalleryBody {...props} focused />
  );
}

function FocusedMediaGallery(props: GalleryProps) {
  const focused = useIsFocused();
  return <GalleryBody {...props} focused={focused} />;
}

function GalleryBody({
  active,
  apiBase,
  attachments,
  onPressMedia,
  postId,
  focused,
  post,
}: GalleryProps & { focused: boolean }) {
  const activity = useMemo(
    () => ({ active, focused, postId }),
    [active, focused, postId]
  );
  const visible = attachments.filter(Boolean);
  if (visible.length === 0) {
    return null;
  }
  return (
    <MediaPostContext.Provider value={post ?? null}>
      <MediaActivityContext.Provider value={activity}>
        <SingleOrGrid
          active={active}
          apiBase={apiBase}
          items={visible}
          onPressMedia={onPressMedia}
          postId={postId}
        />
      </MediaActivityContext.Provider>
    </MediaPostContext.Provider>
  );
}

function SingleOrGrid({
  active = true,
  apiBase,
  items,
  onPressMedia,
  postId,
}: {
  active?: boolean;
  apiBase: string;
  items: FeedMedia[];
  onPressMedia?: (index: number) => void;
  postId: string;
}) {
  const [first, ...rest] = items;
  if (!first) {
    return null;
  }
  if (rest.length > 0) {
    return (
      <MediaGrid
        apiBase={apiBase}
        items={items}
        onPressMedia={onPressMedia}
        postId={postId}
      />
    );
  }
  if (isVideoMedia(first)) {
    return (
      <VideoTile
        key={first.id}
        apiBase={apiBase}
        autoPlayEnabled={active}
        media={first}
        onPressPreview={onPressMedia ? () => onPressMedia(0) : undefined}
        postId={postId}
      />
    );
  }
  if (isAudioMedia(first)) {
    return <AudioRow key={first.id} apiBase={apiBase} media={first} />;
  }
  return (
    <SingleImage
      apiBase={apiBase}
      index={0}
      media={first}
      onPressMedia={onPressMedia}
    />
  );
}

function MediaGrid({
  apiBase,
  items,
  onPressMedia,
  postId,
}: {
  apiBase: string;
  items: FeedMedia[];
  onPressMedia?: (index: number) => void;
  postId: string;
}) {
  // Web FEED_BENTO_LAYOUTS: 2 = uniform squares; 3 = 2 cols with the first
  // spanning 2 rows; 4 = 3 cols with the first spanning 2 rows and the
  // second spanning 2 cols; 5 = 3 cols with the first spanning 2 rows.
  // 6+ keeps the lead pattern, then up to 3 thumbs plus an overflow tile.
  if (items.length === 2) {
    return (
      <View style={styles.grid2}>
        {items.map((media, i) => (
          <View key={media.id} style={styles.gridCell}>
            {mediaCell(apiBase, media, postId, i, onPressMedia)}
          </View>
        ))}
      </View>
    );
  }
  const [first, second, ...rest] = items;
  if (items.length === 3) {
    return (
      <View style={[styles.bentoRow, { aspectRatio: 1 }]}>
        <View style={styles.bentoTall}>
          {first ? mediaCell(apiBase, first, postId, 0, onPressMedia) : null}
        </View>
        <View style={styles.bentoSide}>
          {second ? (
            <View style={styles.bentoCell}>
              {mediaCell(apiBase, second, postId, 1, onPressMedia)}
            </View>
          ) : null}
          {rest[0] ? (
            <View style={styles.bentoCell}>
              {mediaCell(apiBase, rest[0], postId, 2, onPressMedia)}
            </View>
          ) : null}
        </View>
      </View>
    );
  }
  // 4: the second tile spans two columns on top, two squares below.
  // 5+: a 2x2 block on the right; 6+ appends an overflow row.
  if (items.length === 4) {
    const [wide, ...pair] = [second, ...rest];
    return (
      <View style={styles.bento}>
        <View style={[styles.bentoRow, { aspectRatio: 3 / 2 }]}>
          <View style={styles.bentoTall}>
            {first ? mediaCell(apiBase, first, postId, 0, onPressMedia) : null}
          </View>
          <View style={styles.bentoRightWide}>
            {wide ? (
              <View style={styles.bentoWide}>
                {mediaCell(apiBase, wide, postId, 1, onPressMedia)}
              </View>
            ) : null}
            <View style={styles.bentoSideRow}>
              {pair.slice(0, 2).map((media, i) => (
                <View key={media.id} style={styles.bentoCell}>
                  {mediaCell(apiBase, media, postId, 2 + i, onPressMedia)}
                </View>
              ))}
            </View>
          </View>
        </View>
      </View>
    );
  }
  const right = [second, ...rest]
    .filter((media): media is FeedMedia => Boolean(media))
    .slice(0, 4);
  const overflow = items.slice(5);
  return (
    <View style={styles.bento}>
      <View style={[styles.bentoRow, { aspectRatio: 3 / 2 }]}>
        <View style={styles.bentoTall}>
          {first ? mediaCell(apiBase, first, postId, 0, onPressMedia) : null}
        </View>
        <View style={styles.bentoRightWide}>
          <View style={styles.bentoSideRow}>
            {right.slice(0, 2).map((media, i) => (
              <View key={media.id} style={styles.bentoCell}>
                {mediaCell(apiBase, media, postId, 1 + i, onPressMedia)}
              </View>
            ))}
          </View>
          <View style={styles.bentoSideRow}>
            {right.slice(2, 4).map((media, i) => (
              <View key={media.id} style={styles.bentoCell}>
                {mediaCell(apiBase, media, postId, 3 + i, onPressMedia)}
              </View>
            ))}
          </View>
        </View>
      </View>
      {overflow.length > 0 ? (
        <View style={styles.bentoRest}>
          {overflow.slice(0, 3).map((media, i) => (
            <View key={media.id} style={styles.bentoRestCell}>
              {mediaCell(apiBase, media, postId, 5 + i, onPressMedia)}
            </View>
          ))}
          {overflow.length > 3 ? (
            <OverflowTile
              count={overflow.length - 3}
              onPress={() => onPressMedia?.(5 + Math.min(3, overflow.length))}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function mediaCell(
  apiBase: string,
  media: FeedMedia,
  postId: string,
  index: number,
  onPressMedia?: (index: number) => void
) {
  if (isVideoMedia(media)) {
    return (
      <VideoTile
        apiBase={apiBase}
        media={media}
        onPressPreview={onPressMedia ? () => onPressMedia(index) : undefined}
        postId={postId}
        tile
      />
    );
  }
  if (isAudioMedia(media)) {
    return <AudioRow apiBase={apiBase} media={media} />;
  }
  return (
    <GridImage
      apiBase={apiBase}
      index={index}
      media={media}
      onPressMedia={onPressMedia}
    />
  );
}

const styles = StyleSheet.create({
  audioHead: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
  },
  audioMeta: {
    flex: 1,
    minWidth: 0,
  },
  audioName: {
    flex: 1,
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
    minWidth: 0,
  },
  audioPanel: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  audioPlay: {
    alignItems: "center",
    borderRadius: 9999,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  audioTime: {
    flexShrink: 0,
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
    fontWeight: "normal",
  },
  audioTop: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  bento: {
    gap: 8,
  },
  bentoCell: {
    flex: 1,
  },
  bentoRest: {
    flexDirection: "row",
    gap: 8,
  },
  bentoRestCell: {
    flex: 1,
  },
  bentoRightWide: {
    flex: 2,
    gap: 8,
  },
  bentoRow: {
    flexDirection: "row",
    gap: 8,
  },
  bentoSide: {
    flex: 1,
    gap: 8,
  },
  bentoSideRow: {
    flex: 1,
    flexDirection: "row",
    gap: 8,
  },
  bentoTall: {
    flex: 1,
  },
  bentoWide: {
    flex: 1,
  },
  captionBox: {
    backgroundColor: "rgba(0, 0, 0, 0.85)",
    borderRadius: 8,
    boxShadow:
      "0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)",
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  captionRow: {
    alignItems: "center",
    bottom: 48,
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
  compactCaptionRow: { bottom: 72 },
  fill: {
    bottom: 0,
    height: "100%",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
    width: "100%",
  },
  gateAction: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
  },
  gateArt: {
    height: 48,
    width: 48,
  },
  gateBackdrop: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  gateBody: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    lineHeight: 15,
    marginTop: 2,
  },
  gateBtnFill: {
    alignItems: "center",
    borderRadius: 9999,
    height: 36,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  gateBtnText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
    letterSpacing: -0.35,
    ...({ textShadow: "0 1px 1px rgba(0, 0, 0, 0.2)" } as Record<
      string,
      string
    >),
  },
  gateCompact: {
    borderRadius: 12,
    overflow: "hidden",
    position: "relative",
  },
  gateCompactChip: {
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    borderColor: "rgba(255, 255, 255, 0.25)",
    borderRadius: 9999,
    borderWidth: 1,
    bottom: 8,
    justifyContent: "center",
    left: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    position: "absolute",
  },
  gateCompactText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 11,
    fontWeight: "normal",
  },
  gateCopy: {
    flex: 1,
    minWidth: 0,
  },
  gateMask: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  gateOverlay: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    paddingHorizontal: 16,
    position: "absolute",
    right: 0,
    top: 0,
  },
  gatePanel: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    maxWidth: 320,
    padding: 16,
    width: "100%",
  },
  gateRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  gateTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 18,
  },
  gateWrap: {
    aspectRatio: 16 / 10,
    borderRadius: 12,
    minHeight: 200,
    overflow: "hidden",
    position: "relative",
  },
  grid2: {
    flexDirection: "row",
    gap: 8,
  },
  gridCell: {
    aspectRatio: 1,
    flex: 1,
  },
  gridTile: {
    borderRadius: 8,
    height: "100%",
    overflow: "hidden",
    width: "100%",
  },
  gridTileImage: {
    height: "100%",
    width: "100%",
  },
  gridTileWrap: {
    borderRadius: 8,
    height: "100%",
    overflow: "hidden",
    width: "100%",
  },
  mediaTilePressed: {
    opacity: 0.92,
    transform: [{ scale: 0.985 }],
  },
  moderated: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    marginTop: 5,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  moderatedBody: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    lineHeight: 16,
    marginTop: 2,
  },
  moderatedBodyCenter: {
    textAlign: "center",
  },
  moderatedCompact: {
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  moderatedCompactIcon: {
    height: 20,
    width: 20,
  },
  moderatedCompactTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 12,
    fontWeight: "normal",
    lineHeight: 15,
  },
  moderatedContent: {
    flex: 1,
    minWidth: 0,
  },
  moderatedIcon: {
    height: 48,
    width: 48,
  },
  moderatedTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 16,
  },
  moderatedVertical: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "column",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 16,
  },
  muteGradient: {
    alignItems: "center",
    borderRadius: 9999,
    flexDirection: "row",
    gap: 6,
    height: 28,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  muteLabel: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontWeight: "normal",
  },
  mutePill: {
    borderRadius: 9999,
    bottom: 8,
    height: 28,
    left: 8,
    position: "absolute",
  },
  overflowScrim: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  overflowText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
  },
  overflowTile: {
    alignItems: "center",
    aspectRatio: 1,
    flex: 1,
    justifyContent: "center",
    position: "relative",
  },
  pillCircle: {
    alignItems: "center",
    borderRadius: 9999,
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  playBadge: {
    borderRadius: 9999,
    height: 28,
    position: "absolute",
    right: 8,
    top: 8,
    width: 28,
  },
  playNudge: {
    marginLeft: 2,
  },
  playToggle: {
    borderRadius: 9999,
    bottom: 8,
    height: 28,
    position: "absolute",
    right: 8,
    width: 28,
  },
  pressedNudge: {
    transform: [{ translateY: 1 }],
  },
  single: {
    borderRadius: 12,
    maxHeight: 380,
    width: "100%",
  },
  singleLeft: {
    alignItems: "flex-start",
  },
  singlePortrait: {
    borderRadius: 12,
    height: 380,
    maxWidth: "100%",
  },
  singleWrap: {
    borderRadius: 12,
    justifyContent: "center",
    maxHeight: 380,
    overflow: "hidden",
  },
  tileFill: {
    height: "100%",
    width: "100%",
  },
  timeGradient: {
    alignItems: "center",
    borderRadius: 6,
    height: 20,
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  timePill: {
    borderRadius: 6,
    bottom: 44,
    height: 20,
    position: "absolute",
    right: 8,
  },
  timeText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 10,
    fontVariant: ["tabular-nums"],
    fontWeight: "normal",
  },
  videoFrame: {
    overflow: "hidden",
    position: "relative",
  },
  waveBar: {
    flex: 1,
    justifyContent: "center",
  },
  waveBars: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 1,
  },
  waveBox: {
    width: "100%",
  },
  waveFill: {
    borderRadius: 9999,
    height: "100%",
    width: "100%",
  },
  waveform: {
    height: 40,
    marginTop: 8,
  },
});
