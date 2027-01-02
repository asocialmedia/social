import { videoPoster } from "@asm/messages/payload";
import type { MediaVideoAttachment } from "@asm/messages/payload";
import { useEvent, useEventListener } from "expo";
import { useFocusEffect } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import { Play, RotateCcw, X } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaView } from "react-native-safe-area-context";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import {
  clampSeekTarget,
  nextPlaybackSpeed,
} from "@/features/feed/lib/video-speeds";
import { useVideoMuteStore } from "@/features/feed/state/video-mute-store";
import { createPlaybackClock } from "@/features/gusts/lib/playback-clock";
import { MediaPlaybackDock } from "@/features/post/components/media-playback-dock";
import { getApiBaseUrl } from "@/lib/network/api-env";

import { messageImageSource, videoTime } from "../lib/message-image-source";
import { useMessagesIdentity } from "../state/message-identity";
import { ChatDownload } from "./chat-download";
import { MessageImage, mediaUrl } from "./messages-primitives";

let stopActive: (() => void) | undefined;

export function ChatVideo({
  attachment,
  ephemeral,
}: {
  attachment: MediaVideoAttachment;
  ephemeral: boolean;
}) {
  const [active, setActive] = useState(false);
  const poster = videoPoster(attachment.url, attachment.posterUrl);
  const duration = videoTime(attachment.durationSec);
  const ratio =
    attachment.width && attachment.height
      ? attachment.width / attachment.height
      : 16 / 9;
  const close = useCallback(() => setActive(false), []);
  useFocusEffect(
    useCallback(
      () => () => {
        if (stopActive === close) {
          stopActive = undefined;
          close();
        }
      },
      [close]
    )
  );
  return (
    <View
      className="w-full bg-black"
      style={{ aspectRatio: Math.min(2, Math.max(0.78, ratio)) }}
    >
      {poster ? (
        <MessageImage
          cachePolicy={ephemeral ? "none" : "memory"}
          source={mediaUrl(poster)}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {active ? (
        <PlayingVideo url={attachment.url} onClose={close} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Play video"
          className="absolute inset-0 items-center justify-center bg-black/10"
          onPress={() => {
            stopActive?.();
            stopActive = close;
            setActive(true);
          }}
        >
          <View className="size-14 items-center justify-center rounded-full border border-white/50 bg-black/45">
            <Play
              size={26}
              color="white"
              fill="white"
              style={{ marginLeft: 3 }}
            />
          </View>
          {duration ? (
            <Text className="font-sofiaProSoftMed absolute right-2 bottom-2 rounded-full bg-black/65 px-2 py-1 text-xs text-white">
              {duration}
            </Text>
          ) : null}
        </Pressable>
      )}
      {active ? null : (
        <ChatDownload attachment={attachment} ephemeral={ephemeral} />
      )}
    </View>
  );
}

function PlayingVideo({ url, onClose }: { url: string; onClose: () => void }) {
  const { mediaCookie, userId } = useMessagesIdentity();
  const [fullscreen, setFullscreen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const source = useMemo(() => {
    const request = messageImageSource(
      url,
      getApiBaseUrl(),
      userId,
      mediaCookie
    );
    return request.source
      ? {
          uri: request.source.uri,
          headers: request.source.headers,
          useCaching: false,
        }
      : null;
  }, [url, mediaCookie, userId]);
  if (!source) {
    return (
      <Pressable
        className="absolute inset-0 items-center justify-center bg-black/80"
        onPress={onClose}
      >
        <Text className="font-sofiaProSoft text-white">
          Video unavailable · Close
        </Text>
      </Pressable>
    );
  }
  return (
    <Playback
      key={attempt}
      source={source}
      onClose={onClose}
      fullscreen={fullscreen}
      onFullscreen={setFullscreen}
      retry={() => setAttempt((value) => value + 1)}
    />
  );
}

function Playback({
  source,
  onClose,
  fullscreen,
  onFullscreen,
  retry,
}: {
  source: {
    uri: string;
    headers?: Record<string, string>;
    useCaching: boolean;
  };
  onClose: () => void;
  fullscreen: boolean;
  onFullscreen: (value: boolean) => void;
  retry: () => void;
}) {
  const clock = useMemo(() => createPlaybackClock(), []);
  const [rate, setRate] = useState(1);
  const isMuted = useVideoMuteStore((state) => state.isMuted);
  const toggleMute = useVideoMuteStore((state) => state.toggleMuted);
  const player = useVideoPlayer(source, (instance) => {
    instance.timeUpdateEventInterval = 0.25;
    instance.muted = isMuted;
    instance.play();
  });
  const { isPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const { status } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const { duration } = useEvent(player, "sourceLoad", {
    duration: player.duration,
    videoSource: source,
    availableSubtitleTracks: [],
    availableAudioTracks: [],
    availableVideoTracks: [],
  });
  useEventListener(player, "timeUpdate", (event) =>
    clock.set(event.currentTime)
  );
  useEffect(() => {
    // oxlint-disable-next-line react/immutability -- Updates the native player's mute setting.
    player.muted = isMuted;
  }, [isMuted, player]);
  const [screenReader, setScreenReader] = useState(true);
  const [touching, setTouching] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const listener = AccessibilityInfo.addEventListener(
      "screenReaderChanged",
      setScreenReader
    );
    void AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader);
    return () => listener.remove();
  }, []);
  const canHide = isPlaying && !screenReader && status === "readyToPlay";
  const showControls = !canHide || !hidden;
  useEffect(() => {
    if (!canHide || hidden || touching) {
      return;
    }
    const timer = setTimeout(() => setHidden(true), 3000);
    return () => clearTimeout(timer);
  }, [canHide, hidden, touching]);

  const seek = (seconds: number) => {
    // oxlint-disable-next-line react/immutability -- expo-video exposes seeking through this native setter.
    player.currentTime = clampSeekTarget(seconds, 0, duration);
  };
  const togglePlay = () => {
    if (player.playing) {
      player.pause();
    } else if (duration > 0 && player.currentTime >= duration - 0.05) {
      player.replay();
    } else {
      player.play();
    }
  };
  const controls = {
    cycleSpeed: () => {
      const next = nextPlaybackSpeed(rate);
      // oxlint-disable-next-line react/immutability -- Playback speed is a native property.
      player.playbackRate = next;
      setRate(next);
    },
    enterFullscreen: () => onFullscreen(!fullscreen),
    seek,
    seekBy: (by: number) => seek(player.currentTime + by),
    toggleMute,
    togglePlay,
  };
  const playLabel = isPlaying ? "Pause" : "Play";
  const content = (
    <View
      className="absolute inset-0 bg-black"
      onTouchStart={() => setTouching(true)}
      onTouchEnd={() => setTouching(false)}
      onTouchCancel={() => setTouching(false)}
    >
      {status === "error" ? (
        <Pressable
          accessibilityRole="button"
          onPress={retry}
          className="flex-1 items-center justify-center gap-2"
        >
          <RotateCcw color="white" size={20} />
          <Text className="font-sofiaProSoftMed text-sm text-white">
            Retry video
          </Text>
        </Pressable>
      ) : (
        <>
          <VideoView
            player={player}
            nativeControls={false}
            contentFit="contain"
            surfaceType="textureView"
            style={StyleSheet.absoluteFill}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              showControls ? playLabel : "Show video controls"
            }
            onPress={showControls ? togglePlay : () => setHidden(false)}
            style={StyleSheet.absoluteFill}
          />
          {showControls ? (
            <View className="absolute right-0 bottom-0 left-0 bg-black/55 px-2 pb-2">
              <MediaPlaybackDock
                fullscreen={fullscreen}
                showTextControls={false}
                snapshot={{ clock, playing: isPlaying, duration, rate }}
                isMuted={isMuted}
                video={controls}
              />
            </View>
          ) : null}
        </>
      )}
      {showControls ? (
        <View className="absolute top-2 right-2">
          <IconButton3D
            icon={X}
            size={32}
            accessibilityLabel="Close video"
            onPress={onClose}
          />
        </View>
      ) : null}
    </View>
  );
  if (!fullscreen) {
    return content;
  }
  return (
    <MotionModal
      visible
      animationType="fade"
      onRequestClose={() => onFullscreen(false)}
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: "#000" }}>
        <GestureHandlerRootView style={{ flex: 1 }}>
          {content}
        </GestureHandlerRootView>
      </SafeAreaView>
    </MotionModal>
  );
}
