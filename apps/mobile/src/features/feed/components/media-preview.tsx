import { externalReplyTarget } from "@asm/protocols/discovery";
import { useEventListener } from "expo";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { useVideoPlayer, VideoView } from "expo-video";
import {
  ArrowBigDown,
  ArrowBigUp,
  Bookmark,
  CornerDownRight,
  Download,
  Maximize2,
  MessageSquare,
  Share2,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useMemo, useCallback, useEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";
import {
  AppState,
  Modal,
  Pressable,
  ScrollView,
  Share,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import noMediaImage from "@/assets/images/nomedia.png";
import { toast, Toaster } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  BOOKMARK_ACTIVE_SHADOWS,
  BOOKMARK_GRADIENT,
  ORANGE_GRADIENT,
  PURPLE_GRADIENT,
  VOTE_DOWN_SHADOWS,
  VOTE_DOWN_SHADOWS_DARK,
  VOTE_UP_SHADOWS,
  VOTE_UP_SHADOWS_DARK,
  panel3d,
} from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import {
  replyTargetFromPost,
  useComposerStore,
} from "@/features/composer/state/composer-store";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { haptic } from "@/lib/interaction/haptics";
import { mobileMark } from "@/lib/lifecycle/mobile-performance";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import {
  amplificationFeedback,
  bookmarkFeedback,
} from "../lib/engagement-feedback";
import { getUserVote, isBookmarkedByUser } from "../lib/feed-types";
import {
  mediaDimensionsCache,
  mediaDimensionsKey,
} from "../lib/media-dimensions";
import { DownloadRateLimitedError } from "../lib/media-download";
import { mediaPreviewLayout } from "../lib/media-preview-layout";
import {
  feedPreviewImageUrl,
  isGifMedia,
  isVideoMedia,
  mediaImageUrl,
  mediaVideoSource,
  nextVideoSource,
  videoPosterUrl,
} from "../lib/media-url";
import type { VideoSourceStep } from "../lib/media-url";
import { downloadMedia, saveMedia } from "../lib/save-media";
import { useMediaPreviewStore } from "../state/media-preview-store";
import type { MediaPreviewRequest } from "../state/media-preview-store";
import { useExternalFeedback } from "../state/use-external-feedback";
import { useExternalInteractions } from "../state/use-external-interactions";
import { usePostEngagement } from "../state/use-post-engagement";

function createDismissGesture(
  dragOffset: SharedValue<number>,
  menuHeight: number,
  close: () => void
) {
  return Gesture.Pan()
    .activeOffsetY(6)
    .onUpdate((event) => {
      dragOffset.set(Math.max(0, event.translationY));
    })
    .onFinalize((event, success) => {
      if (
        success &&
        (event.translationY > menuHeight * 0.22 || event.velocityY > 850)
      ) {
        scheduleOnRN(close);
      } else {
        dragOffset.set(
          withTiming(0, { duration: 145, reduceMotion: ReduceMotion.System })
        );
      }
    });
}

function MediaAction({
  action,
  busy,
  centered = false,
  color,
  icon: Icon,
  iconColor,
  label,
  selected,
  surface,
}: {
  action: () => void;
  busy: boolean;
  centered?: boolean;
  color: string;
  icon: LucideIcon;
  iconColor: string;
  label: string;
  selected?: boolean;
  surface?: Pick<ComponentProps<typeof Gradient3D>, "colors" | "shadows">;
}) {
  const activePill = centered && selected ? surface : undefined;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      collapsable={false}
      accessibilityState={{ disabled: busy, selected }}
      disabled={busy}
      onPress={action}
      className={
        centered ? "justify-center px-3 py-0" : "justify-center px-3 py-2"
      }
      style={{
        alignItems: centered ? "center" : "stretch",
        minHeight: 44,
        width: centered ? "50%" : "100%",
      }}
    >
      {({ pressed }) => (
        <View
          className={
            centered
              ? "flex-row items-center justify-center gap-2"
              : "flex-row items-center gap-3"
          }
          collapsable={false}
          testID={`media-action-content-${label}`}
          style={{
            minHeight: centered ? 38 : undefined,
            opacity: (busy ? 0.5 : 1) * (pressed ? 0.6 : 1),
            width: centered ? "90%" : undefined,
          }}
        >
          {activePill ? (
            <View
              pointerEvents="none"
              style={{
                bottom: 0,
                left: 0,
                position: "absolute",
                right: 0,
                top: 0,
              }}
            >
              <Gradient3D
                {...activePill}
                radius={19}
                style={{ height: "100%", width: "100%" }}
              />
            </View>
          ) : null}
          <View
            className="items-center justify-center"
            style={{ height: centered ? 22 : 28, width: centered ? 22 : 28 }}
          >
            {selected && surface && !centered ? (
              <Gradient3D {...surface} style={{ height: 28, width: 28 }}>
                <Icon color="#ffffff" fill="#ffffff" size={16} />
              </Gradient3D>
            ) : (
              <Icon
                color={activePill ? "#ffffff" : iconColor}
                fill={activePill ? "#ffffff" : "none"}
                size={22}
              />
            )}
          </View>
          <Text
            style={{
              color: activePill ? "#ffffff" : color,
              flexShrink: centered ? 1 : undefined,
              fontFamily: "SofiaProMed",
              fontSize: 15,
              lineHeight: 22,
            }}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const PREVIEW_BUFFER_OPTIONS = {
  maxBufferBytes: 8 * 1024 * 1024,
  minBufferForPlayback: 1.5,
  preferredForwardBufferDuration: 8,
};

function PreviewVideo({
  onFirstFrame,
  request,
}: {
  onFirstFrame: () => void;
  request: MediaPreviewRequest;
}) {
  const apiBase = getApiBaseUrl();
  const [step, setStep] = useState<VideoSourceStep>("primary");
  const player = useVideoPlayer(
    mediaVideoSource(apiBase, request.media, step),
    (instance) => {
      // oxlint-disable-next-line react/immutability -- muting is expo-video's documented player API; no setter exists
      instance.muted = true;
      // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
      instance.loop = true;
      // oxlint-disable-next-line react/immutability -- configure the native buffer as one object
      instance.bufferOptions = PREVIEW_BUFFER_OPTIONS;
      if (AppState.currentState === "active") {
        instance.play();
      }
    }
  );
  useEventListener(player, "statusChange", (event) => {
    if (event.status === "error") {
      const next = nextVideoSource(request.media, step);
      if (next) {
        setStep(next);
      }
    }
  });
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        player.play();
      } else {
        player.pause();
      }
    });
    return () => listener.remove();
  }, [player]);
  return (
    <VideoView
      player={player}
      nativeControls={false}
      pointerEvents="none"
      contentFit="contain"
      surfaceType="textureView"
      onFirstFrameRender={onFirstFrame}
      style={{ height: "100%", position: "absolute", width: "100%" }}
    />
  );
}
export function MediaPreview({ request }: { request: MediaPreviewRequest }) {
  const { theme, isDark } = useAppTheme();
  const { user } = useSessionContext();
  const router = useRouter();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const progress = useSharedValue(0);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFirstFrame, setVideoFirstFrame] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const closing = useRef(false);
  const afterClose = useRef<(() => void) | null>(null);
  const mounted = useRef(true);
  const bottomPadding = Math.max(insets.bottom, 12);
  const menuHeight = Math.min(
    (window.height - insets.bottom) * 0.48,
    7 * 44 + 6 * 4 + 32 + bottomPadding + 16
  );
  const sheetTop = window.height - menuHeight;
  const dragOffset = useSharedValue(0);
  const panel = panel3d(isDark);
  const knownDimensions = mediaDimensionsCache.get(
    mediaDimensionsKey(getApiBaseUrl(), request.media.id)
  );
  const target = mediaPreviewLayout(
    window,
    knownDimensions ?? request.media,
    insets.top,
    request.bounds,
    sheetTop
  );
  const { media, post } = request;
  const nativeEngagement = usePostEngagement({
    aura: post.aura ?? 0,
    initialBookmarked: isBookmarkedByUser(post, user?.id),
    postId: post.id,
    userVote: getUserVote(post),
    viewerId: post.external ? null : (user?.id ?? null),
  });
  const externalInteraction = useExternalInteractions(
    post.external ?? { id: post.id }
  );
  const externalFeedback = useExternalFeedback(
    post.external ?? { author: { id: post.userId ?? "" }, id: post.id }
  );
  const engagement = post.external
    ? {
        aura: externalInteraction.state.amplifications,
        isBookmarkedByUser: externalInteraction.state.bookmarked,
        userVote: externalInteraction.state.amplified ? 1 : 0,
      }
    : nativeEngagement.engagement;
  const toggleBookmark = async () => {
    await (post.external
      ? externalInteraction.mutate({
          action: "bookmark",
          active: !externalInteraction.state.bookmarked,
          uri: post.external.id,
        })
      : nativeEngagement.toggleBookmark());
    if (!post.external) {
      toast(bookmarkFeedback(!engagement.isBookmarkedByUser));
    }
  };
  const vote = async (value: 1 | -1) => {
    if (post.external) {
      await (value === 1
        ? externalInteraction.mutate({
            action: "amplify",
            active: !externalInteraction.state.amplified,
            uri: post.external.id,
          })
        : externalFeedback("post"));
    } else {
      const confirmed = await nativeEngagement.vote(value);
      if (confirmed && value === 1) {
        toast(amplificationFeedback(confirmed.userVote === 1));
      }
    }
  };
  const finishClose = useCallback(() => {
    const next = afterClose.current;
    afterClose.current = null;
    const store = useMediaPreviewStore.getState();
    const stillCurrent = store.request === request;
    if (stillCurrent) {
      store.close();
    }
    mobileMark("media.closed");
    if (stillCurrent) {
      return next?.();
    }
  }, [request]);
  const close = useCallback(
    (next?: () => void) => {
      if (closing.current) {
        return;
      }
      closing.current = true;
      mobileMark("media.closing");
      afterClose.current = next ?? null;
      setVideoReady(false);
      setVideoFirstFrame(false);
      progress.set(
        withTiming(
          0,
          { duration: 160, reduceMotion: ReduceMotion.System },
          (finished) => {
            if (finished) {
              scheduleOnRN(finishClose);
            }
          }
        )
      );
    },
    [finishClose, progress]
  );
  const enableVideo = useCallback(() => {
    if (mounted.current && !closing.current) {
      setVideoReady(true);
    }
  }, []);
  const handleVideoFirstFrame = useCallback(() => {
    if (mounted.current && !closing.current) {
      setVideoFirstFrame(true);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    mobileMark("media.mounted");
    progress.set(
      withTiming(
        1,
        { duration: 180, reduceMotion: ReduceMotion.System },
        (finished) => {
          if (finished) {
            scheduleOnRN(enableVideo);
          }
        }
      )
    );
    return () => {
      mounted.current = false;
    };
  }, [enableVideo, progress]);
  const previewStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ scale: 0.96 + 0.04 * progress.get() }],
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: menuHeight * (1 - progress.get()) + dragOffset.get() },
    ],
  }));
  const dismissGesture = useMemo(
    // oxlint-disable-next-line react/refs -- close reads the modal refs only after the release event
    () => createDismissGesture(dragOffset, menuHeight, close),
    [close, dragOffset, menuHeight]
  );
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.get() * 0.78,
  }));
  const requireUser = (action: () => void) => {
    if (user) {
      action();
    } else {
      close(() => router.push("/login"));
    }
  };
  const run = async (action: () => Promise<unknown>, feedback = true) => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    if (feedback) {
      haptic();
    }
    setBusy(true);
    try {
      await action();
    } catch (error) {
      if (feedback) {
        haptic("error");
      }
      if (error instanceof DownloadRateLimitedError) {
        toast({
          description: "Slow down and try again.",
          title: "Too many downloads",
          variant: "destructive",
        });
      } else {
        toast({
          description:
            error instanceof Error ? error.message : "Please try again.",
          title: "Couldn't complete the action",
          variant: "destructive",
        });
      }
    }
    busyRef.current = false;
    if (mounted.current) {
      setBusy(false);
    }
  };
  const save = async () => {
    await saveMedia(post, media);
    haptic("success");
    toast({ title: "Saved to your gallery" });
  };
  const share = async () => {
    if (!(await Sharing.isAvailableAsync())) {
      await Share.share({
        message:
          post.external?.url ?? `https://asocialmedia.cc/posts/${post.id}`,
      });
      return;
    }
    const { descriptor, file } = await downloadMedia(post, media);
    await Sharing.shareAsync(file.uri, {
      dialogTitle: "Share media",
      mimeType: descriptor.mimeType,
    });
  };
  const actions = [
    {
      action: () => {
        requireUser(() => {
          close(() => {
            void run(save);
          });
        });
      },
      icon: Download,
      label: "Save media",
    },
    {
      action: () => {
        requireUser(() => {
          void run(share);
        });
      },
      icon: Share2,
      label: "Share media",
    },
    {
      action: () =>
        requireUser(() =>
          close(() =>
            useComposerStore
              .getState()
              .open(
                "post",
                post.external
                  ? externalReplyTarget(post.external)
                  : replyTargetFromPost(post)
              )
          )
        ),
      icon: CornerDownRight,
      label: "Respond",
    },
    {
      action: () =>
        requireUser(() => {
          haptic();
          close(() =>
            router.push(
              post.external
                ? {
                    params: { uri: post.external.id },
                    pathname: "/external-post",
                  }
                : {
                    params: { eddie: "1", postId: post.id },
                    pathname: "/posts/[postId]",
                  }
            )
          );
        }),
      icon: MessageSquare,
      label: "Eddie",
    },
    {
      action: () =>
        requireUser(() => {
          void run(toggleBookmark, false);
        }),
      icon: Bookmark,
      label: engagement.isBookmarkedByUser ? "Bookmarked" : "Bookmark",
      selected: engagement.isBookmarkedByUser,
      surface: { colors: BOOKMARK_GRADIENT, shadows: BOOKMARK_ACTIVE_SHADOWS },
    },
    {
      action: () => {
        haptic();
        close(() =>
          router.push(
            post.external
              ? {
                  params: {
                    index: String(
                      Math.max(
                        0,
                        (post.attachments ?? []).findIndex(
                          (item) => item.id === media.id
                        )
                      )
                    ),
                    uri: post.external.id,
                  },
                  pathname: "/external-media",
                }
              : {
                  params: {
                    index: String(
                      Math.max(
                        0,
                        (post.attachments ?? []).findIndex(
                          (item) => item.id === media.id
                        )
                      )
                    ),
                    postId: post.id,
                  },
                  pathname: "/posts/[postId]/media/[index]",
                }
          )
        );
      },
      icon: Maximize2,
      label: "Open full screen",
    },
  ];
  const apiBase = getApiBaseUrl();
  const isVideo = isVideoMedia(media);
  const stillUri = isVideo
    ? videoPosterUrl(apiBase, media)
    : mediaImageUrl(apiBase, media);
  const placeholderPreviewUri = isVideo
    ? null
    : feedPreviewImageUrl(apiBase, media);
  const imagePlaceholder =
    media.blurDataUrl ??
    (placeholderPreviewUri && placeholderPreviewUri !== stillUri
      ? { uri: placeholderPreviewUri }
      : undefined);
  const showStill = !isVideo || !videoReady || !videoFirstFrame;
  const voteActions = [
    {
      action: () =>
        requireUser(() => {
          void run(() => vote(1), false);
        }),
      icon: ArrowBigUp,
      label: engagement.userVote === 1 ? "Amplified" : "Amplify",
      selected: engagement.userVote === 1,
      surface: {
        colors: ORANGE_GRADIENT,
        shadows: isDark ? VOTE_UP_SHADOWS_DARK : VOTE_UP_SHADOWS,
      },
    },
    {
      action: () =>
        requireUser(() => {
          void run(() => vote(-1), false);
        }),
      icon: ArrowBigDown,
      label: engagement.userVote === -1 ? "Muted" : "Mute",
      selected: engagement.userVote === -1,
      surface: {
        colors: PURPLE_GRADIENT,
        shadows: isDark ? VOTE_DOWN_SHADOWS_DARK : VOTE_DOWN_SHADOWS,
      },
    },
  ];
  return (
    <Modal
      hardwareAccelerated
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={() => close()}
    >
      <GestureHandlerRootView className="flex-1">
        <Animated.View
          pointerEvents="none"
          style={[
            {
              backgroundColor: "black",
              bottom: 0,
              left: 0,
              position: "absolute",
              right: 0,
              top: 0,
            },
            backdropStyle,
          ]}
        />
        <Pressable
          accessibilityLabel="Close media preview"
          accessibilityRole="button"
          onPress={() => close()}
          className="absolute inset-0"
        />
        <Animated.View
          pointerEvents="none"
          style={[
            {
              backgroundColor: "#161616",
              borderColor: "rgba(255,255,255,0.22)",
              borderRadius: 18,
              borderWidth: 1,
              height: target.height,
              left: target.x,
              overflow: "hidden",
              position: "absolute",
              top: target.y,
              width: target.width,
            },
            previewStyle,
          ]}
        >
          {isVideo && videoReady ? (
            <PreviewVideo
              onFirstFrame={handleVideoFirstFrame}
              request={request}
            />
          ) : null}
          {showStill ? (
            <Image
              accessibilityLabel={media.altText ?? "Media preview"}
              cachePolicy={
                imageFailed || !stillUri
                  ? "none"
                  : imageCachePolicy(stillUri, !isVideo && isGifMedia(media))
              }
              contentFit="contain"
              onError={() => setImageFailed(true)}
              source={
                imageFailed || !stillUri ? noMediaImage : { uri: stillUri }
              }
              placeholder={imageFailed ? undefined : imagePlaceholder}
              placeholderContentFit="contain"
              recyclingKey={media.id}
              style={{ height: "100%", position: "absolute", width: "100%" }}
            />
          ) : null}
        </Animated.View>
        <Animated.View
          testID="media-actions-sheet"
          accessibilityViewIsModal
          onAccessibilityEscape={() => close()}
          style={[
            sheetStyle,
            {
              position: "absolute",
              bottom: 0,
              backgroundColor: theme.cardBg,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              height: menuHeight,
              overflow: "hidden",
              paddingBottom: bottomPadding,
              width: window.width,
            },
          ]}
        >
          <View
            pointerEvents="none"
            style={{
              backgroundColor: theme.cardBg,
              borderColor: panel.border,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              borderWidth: 1,
              bottom: -16,
              boxShadow: panel.shadows,
              left: 0,
              position: "absolute",
              right: 0,
              top: 0,
            }}
          />
          <GestureDetector gesture={dismissGesture}>
            <View
              collapsable={false}
              style={{
                alignItems: "center",
                height: 32,
                justifyContent: "center",
              }}
            >
              <View
                style={{
                  backgroundColor: theme.dividerText,
                  borderRadius: 2,
                  height: 4,
                  width: 36,
                }}
              />
            </View>
          </GestureDetector>
          <ScrollView
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              gap: 4,
              paddingHorizontal: 16,
              paddingVertical: 2,
            }}
          >
            <View className="flex-row">
              {/* oxlint-disable-next-line react/refs -- descriptors contain press callbacks; refs are read only on a press */}
              {voteActions.map((item) => (
                <MediaAction
                  key={item.label}
                  {...item}
                  busy={busy}
                  centered
                  color={theme.inputText}
                  iconColor={theme.dividerText}
                />
              ))}
            </View>
            {/* oxlint-disable-next-line react/refs -- descriptors contain press callbacks; refs are read only on a press */}
            {actions.map((item) => (
              <MediaAction
                key={item.label}
                {...item}
                busy={busy}
                color={theme.inputText}
                iconColor={theme.dividerText}
              />
            ))}
          </ScrollView>
        </Animated.View>
        <Toaster />
      </GestureHandlerRootView>
    </Modal>
  );
}
