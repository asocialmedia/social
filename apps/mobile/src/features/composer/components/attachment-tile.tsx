import { useEvent } from "expo";
// Composer attachment tile, 1:1 port of web's attachment-preview.tsx:
// - image: natural aspect on an apple-panel frame (portrait 320 tall, GIFs
//   contained at 280, landscapes full width, all capped at 380)
// - video: muted looping local preview with rail-3d chips (file name top-
//   left, mute bottom-left, play/pause + m:ss clock bottom-right)
// - audio: orange play button, file name + clock, progress-colored bars
// Under the media, the action bar follows the upload: orange progress bar
// with "N% · Stage…" + danger cancel while uploading; an apple-panel error
// row (dark retry badge, title, "Failed at … · will resume where it left
// off", orange Retry, remove) on failure; "Processing in background · you
// can publish now" while the server finishes; a floating remove button
// once settled. The ALT chip (rail-3d) opens the alt editor, like tapping
// the tile body.
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import {
  Film,
  Pencil,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ViewStyle } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import noMediaImage from "@/assets/images/nomedia.png";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import {
  APPLE_PANEL_TOKENS,
  DARK_CHIP_GRADIENT,
  DARK_CHIP_SHADOWS,
  ORANGE_BUTTON_SHADOWS,
  ORANGE_GRADIENT,
  RAIL_BUTTON,
  themeText,
} from "@/components/surface/recipes";
import { formatFileName } from "@/features/feed/lib/media-url";
import { EQ_FALLBACK_HEIGHTS } from "@/features/feed/lib/waveform";
import { uploadProgressInfo } from "@/features/media-upload/lib/upload-status";
import type { UploadStage } from "@/features/media-upload/lib/upload-status";
import type { DraftAttachment } from "@/features/media-upload/state/attachment-store";
import { useAppTheme } from "@/theme";

import { attachmentFrame } from "../lib/attachment-frame";
import { reveal, dismiss } from "./composer-motion";

const PROGRESS_TRACK_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(170, 60, 0, 0.5), 0 1px 2px rgba(0, 0, 0, 0.25)";

function stageText(stage: UploadStage | null): string {
  switch (stage) {
    case "queued": {
      return "Queued…";
    }
    case "scanning": {
      return "Scanning…";
    }
    case "processing": {
      return "Processing…";
    }
    default: {
      return "Uploading…";
    }
  }
}

function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function RailChip({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.rail,
        {
          backgroundColor: RAIL_BUTTON.background,
          boxShadow: RAIL_BUTTON.shadows,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

function VideoPreview({ attachment }: { attachment: DraftAttachment }) {
  const [muted, setMuted] = useState(true);
  const [firstFrame, setFirstFrame] = useState(false);
  const player = useVideoPlayer(attachment.uri, (created) => {
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    created.loop = true;
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    created.muted = true;
    // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
    created.timeUpdateEventInterval = 0.5;
  });
  const { isPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const time = useEvent(player, "timeUpdate", {
    bufferedPosition: 0,
    currentLiveTimestamp: null,
    currentOffsetFromLive: null,
    currentTime: 0,
  });
  return (
    <View style={[styles.mediaFrame, styles.previewFill]}>
      {firstFrame ? null : (
        <View style={styles.center}>
          <Film color="rgba(128, 128, 128, 0.4)" size={48} />
        </View>
      )}
      <VideoView
        contentFit="cover"
        nativeControls={false}
        onFirstFrameRender={() => setFirstFrame(true)}
        player={player}
        style={StyleSheet.absoluteFill}
        surfaceType="textureView"
      />
      <RailChip style={styles.nameChip}>
        <Text numberOfLines={1} style={styles.railText}>
          {formatFileName(attachment.name)}
        </Text>
      </RailChip>
      <Pressable
        accessibilityLabel={muted ? "Unmute video" : "Mute video"}
        accessibilityRole="button"
        hitSlop={6}
        onPress={() => {
          const next = !muted;
          // oxlint-disable-next-line react/immutability -- expo-video's documented player API; no setter exists
          player.muted = next;
          setMuted(next);
        }}
        style={styles.muteChipWrap}
      >
        <RailChip style={styles.roundRail}>
          {muted ? (
            <VolumeX color="#ffffff" size={14} />
          ) : (
            <Volume2 color="#ffffff" size={14} />
          )}
        </RailChip>
      </Pressable>
      <View style={styles.playChipWrap}>
        <RailChip style={styles.playRail}>
          <Pressable
            accessibilityLabel={isPlaying ? "Pause video" : "Play video"}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => (isPlaying ? player.pause() : player.play())}
          >
            {isPlaying ? (
              <Pause color="#ffffff" size={14} />
            ) : (
              <Play color="#ffffff" size={14} />
            )}
          </Pressable>
          <Text style={styles.railText}>
            {clock(time.currentTime)} / {clock(player.duration)}
          </Text>
        </RailChip>
      </View>
    </View>
  );
}

function AudioPreview({ attachment }: { attachment: DraftAttachment }) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const panel = isDark ? APPLE_PANEL_TOKENS.dark : APPLE_PANEL_TOKENS.light;
  const player = useAudioPlayer(attachment.uri, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const fraction =
    status.duration > 0 ? Math.min(1, status.currentTime / status.duration) : 0;
  const played = fraction * EQ_FALLBACK_HEIGHTS.length;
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
      <Pressable
        accessibilityLabel={status.playing ? "Pause audio" : "Play audio"}
        accessibilityRole="button"
        onPress={() => (status.playing ? player.pause() : player.play())}
      >
        <Gradient3D
          colors={ORANGE_GRADIENT}
          shadows={ORANGE_BUTTON_SHADOWS}
          style={styles.audioPlay}
        >
          {status.playing ? (
            <Pause color="#ffffff" fill="#ffffff" size={20} />
          ) : (
            <Play color="#ffffff" fill="#ffffff" size={20} />
          )}
        </Gradient3D>
      </Pressable>
      <View style={styles.audioMeta}>
        <View style={styles.audioHead}>
          <Text
            numberOfLines={1}
            style={[styles.audioName, { color: text.foreground }]}
          >
            {formatFileName(attachment.name)}
          </Text>
          <Text style={[styles.audioTime, { color: text.muted }]}>
            {clock(status.currentTime)} / {clock(status.duration)}
          </Text>
        </View>
        <View style={styles.bars}>
          {EQ_FALLBACK_HEIGHTS.map((height, index) => (
            <View
              key={index}
              style={[
                styles.bar,
                {
                  backgroundColor:
                    index < played ? "#ff9500" : "rgba(113, 113, 122, 0.3)",
                  height: `${Math.max(12, height * 100)}%`,
                },
              ]}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

function UploadProgress({ percent }: { percent: number }) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(
      withTiming(percent, { duration: 165, reduceMotion: ReduceMotion.System })
    );
  }, [percent, progress]);
  const fill = useAnimatedStyle(() => ({
    width: `${progress.get()}%` as const,
  }));
  return (
    <Animated.View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={[styles.progressFill, fill]}
    >
      <Gradient3D
        colors={ORANGE_GRADIENT}
        shadows=""
        style={styles.progressFill}
      />
    </Animated.View>
  );
}

function ImagePreview({
  attachment,
  onError,
}: {
  attachment: DraftAttachment;
  onError: () => void;
}) {
  const reduced = useReducedMotion();
  const { isDark } = useAppTheme();
  const panel = isDark ? APPLE_PANEL_TOKENS.dark : APPLE_PANEL_TOKENS.light;
  return (
    <View
      style={[
        styles.mediaFrame,
        {
          backgroundColor: panel.background,
          borderColor: panel.border,
          borderWidth: 1,
          boxShadow: panel.shadows,
        },
        styles.previewFill,
      ]}
    >
      <Image
        accessibilityLabel={attachment.altText || attachment.name}
        contentFit={attachment.isGif ? "contain" : "cover"}
        transition={reduced ? 0 : 120}
        onError={onError}
        source={{ uri: attachment.uri }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

export function AttachmentTile({
  attachment,
  gust = false,
  onChangeVideo,
  onEditAlt,
  onEditMedia,
  onRemove,
  onRetry,
}: {
  attachment: DraftAttachment;
  gust?: boolean;
  onChangeVideo?: () => void;
  onEditAlt?: () => void;
  onEditMedia?: () => void;
  onRemove: () => void;
  onRetry: () => void;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const panel = isDark ? APPLE_PANEL_TOKENS.dark : APPLE_PANEL_TOKENS.light;
  const [availableWidth, setAvailableWidth] = useState(1);
  const [previewFailed, setPreviewFailed] = useState(false);
  const hasError =
    attachment.status === "error" || attachment.status === "detached";
  const isUploading = attachment.status === "uploading";

  let preview: React.ReactNode;
  if (previewFailed) {
    preview = (
      <View style={[styles.mediaFrame, styles.previewFill]}>
        <Image
          accessibilityLabel={attachment.name}
          contentFit="cover"
          source={noMediaImage}
          style={[StyleSheet.absoluteFill, { opacity: 0.5 }]}
        />
      </View>
    );
  } else if (attachment.family === "VIDEO") {
    preview = <VideoPreview attachment={attachment} />;
  } else if (attachment.family === "AUDIO") {
    preview = <AudioPreview attachment={attachment} />;
  } else {
    preview = (
      <ImagePreview
        attachment={attachment}
        onError={() => setPreviewFailed(true)}
      />
    );
  }

  let actionBar: React.ReactNode;
  if (isUploading) {
    const { label, percent } = uploadProgressInfo(
      attachment.stage,
      attachment.bytesPercent
    );
    actionBar = (
      <View style={[styles.progressRow, gust && { flexWrap: "wrap", gap: 6 }]}>
        <View
          style={[
            styles.progressTrack,
            gust && { flexBasis: "100%", minWidth: "100%" },
            {
              backgroundColor: isDark
                ? "rgba(255, 255, 255, 0.1)"
                : "rgba(0, 0, 0, 0.1)",
              boxShadow: PROGRESS_TRACK_SHADOWS,
            },
          ]}
        >
          <UploadProgress percent={percent} />
        </View>
        <Text style={[styles.progressLabel, { color: text.muted }]}>
          {label}
        </Text>
      </View>
    );
  } else if (hasError) {
    actionBar = (
      <View
        style={[
          styles.errorRow,
          {
            backgroundColor: panel.background,
            borderColor: panel.border,
            boxShadow: panel.shadows,
          },
        ]}
      >
        <Gradient3D
          colors={DARK_CHIP_GRADIENT}
          shadows={DARK_CHIP_SHADOWS}
          style={styles.errorBadge}
        >
          <RefreshCw color="#ffffff" size={16} />
        </Gradient3D>
        <View style={styles.errorCopy}>
          <Text
            numberOfLines={1}
            style={[styles.errorTitle, { color: text.foreground }]}
          >
            {attachment.error ?? "Upload failed"}
          </Text>
          {attachment.status === "error" && attachment.failedStage ? (
            <Text
              numberOfLines={1}
              style={[styles.errorSub, { color: text.muted }]}
            >
              Failed at {stageText(attachment.failedStage).toLowerCase()} · will
              resume where it left off
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityLabel="Retry upload"
          accessibilityRole="button"
          onPress={onRetry}
        >
          {({ pressed }) => (
            <Gradient3D
              colors={ORANGE_GRADIENT}
              shadows={ORANGE_BUTTON_SHADOWS}
              style={[styles.retryButton, pressed && styles.pressed]}
            >
              <RefreshCw color="#ffffff" size={14} />
              <Text style={styles.retryText}>Retry</Text>
            </Gradient3D>
          )}
        </Pressable>
      </View>
    );
  } else if (attachment.status === "processing") {
    actionBar = (
      <View
        style={[
          styles.processingRow,
          {
            backgroundColor: isDark
              ? "rgba(48, 48, 48, 0.7)"
              : "rgba(232, 232, 232, 0.7)",
          },
        ]}
      >
        <Text
          numberOfLines={1}
          style={[styles.processingText, { color: text.muted }]}
        >
          Processing in background · you can publish now
        </Text>
      </View>
    );
  } else {
    actionBar = null;
  }

  // The ALT chip clears the media controls: video's mute toggle, audio's
  // play button, or the tile edge.
  let altLeft = 8;
  if (attachment.family === "VIDEO") {
    altLeft = 40;
  } else if (attachment.family === "AUDIO") {
    altLeft = 64;
  }

  return (
    <View
      style={styles.tile}
      onLayout={(event) => setAvailableWidth(event.nativeEvent.layout.width)}
    >
      <View
        style={[
          styles.previewContainer,
          attachmentFrame({ ...attachment, gust }, availableWidth),
        ]}
      >
        <Pressable
          accessibilityHint={
            onChangeVideo
              ? "Change the Gust video"
              : "Opens the alt text editor"
          }
          accessibilityLabel={formatFileName(attachment.name)}
          disabled={
            hasError ||
            isUploading ||
            (!onChangeVideo && (!onEditAlt || attachment.family === "VIDEO"))
          }
          onPress={onChangeVideo ?? onEditAlt}
          style={(isUploading || hasError) && styles.dimmed}
        >
          {preview}
        </Pressable>
        {onEditMedia ? (
          <View style={{ left: 8, position: "absolute", top: 8, zIndex: 10 }}>
            <IconButton3D
              accessibilityLabel={attachment.isGif ? "Edit GIF" : "Edit image"}
              icon={Pencil}
              size={32}
              onPress={onEditMedia}
            />
          </View>
        ) : null}
        {onEditAlt && !isUploading && !hasError ? (
          <Pressable
            accessibilityLabel={
              attachment.altText
                ? "Edit alt text"
                : "Add alt text to this media"
            }
            accessibilityRole="button"
            hitSlop={4}
            onPress={onEditAlt}
            style={[styles.altChipWrap, { left: altLeft }]}
          >
            <RailChip style={styles.altChip}>
              <Text numberOfLines={1} style={styles.railText}>
                {attachment.altText ? "ALT" : "Add alt text"}
              </Text>
            </RailChip>
          </Pressable>
        ) : null}
        <View style={styles.settledRemove}>
          <IconButton3D
            accessibilityLabel={
              isUploading ? "Cancel upload" : "Remove attachment"
            }
            danger={isUploading}
            icon={X}
            onPress={onRemove}
          />
        </View>
      </View>
      {actionBar ? (
        <Animated.View
          entering={reveal}
          exiting={dismiss}
          key={attachment.status}
        >
          {actionBar}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  altChip: {
    height: 28,
    paddingHorizontal: 10,
  },
  altChipWrap: {
    bottom: 8,
    maxWidth: "70%",
    position: "absolute",
  },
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
  },
  audioPanel: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    padding: 12,
    width: "100%",
  },
  audioPlay: {
    height: 48,
    width: 48,
  },
  audioTime: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  bar: {
    borderRadius: 9999,
    flex: 1,
  },
  bars: {
    alignItems: "center",
    flexDirection: "row",
    gap: 1,
    height: 40,
    marginTop: 8,
  },
  center: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  dimmed: {
    opacity: 0.6,
  },
  errorBadge: {
    height: 32,
    width: 32,
  },
  errorCopy: {
    flex: 1,
    minWidth: 0,
  },
  errorRow: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginTop: 8,
    padding: 10,
  },
  errorSub: {
    fontFamily: "SofiaProReg",
    fontSize: 11,
  },
  errorTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  mediaFrame: {
    borderRadius: 16,
    overflow: "hidden",
  },
  muteChipWrap: {
    bottom: 8,
    left: 8,
    position: "absolute",
  },
  nameChip: {
    left: 8,
    maxWidth: "70%",
    paddingHorizontal: 10,
    position: "absolute",
    top: 8,
  },
  playChipWrap: {
    bottom: 8,
    position: "absolute",
    right: 8,
  },
  playRail: {
    gap: 6,
    paddingHorizontal: 6,
  },
  pressed: {
    transform: [{ translateY: 1 }],
  },
  previewContainer: { alignSelf: "flex-start", position: "relative" },
  previewFill: { height: "100%", width: "100%" },
  processingRow: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  processingText: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 12,
  },
  progressFill: {
    height: "100%",
  },
  progressLabel: {
    fontFamily: "SofiaProBold",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  progressRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    marginTop: 8,
  },
  progressTrack: {
    borderRadius: 9999,
    flex: 1,
    height: 8,
    overflow: "hidden",
  },
  rail: {
    alignItems: "center",
    borderRadius: 9999,
    flexDirection: "row",
    height: 28,
  },
  railText: {
    color: "rgba(255, 255, 255, 0.95)",
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  retryButton: {
    flexDirection: "row",
    gap: 6,
    height: 32,
    paddingHorizontal: 14,
  },
  retryText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  roundRail: {
    justifyContent: "center",
    width: 28,
  },
  settledRemove: {
    position: "absolute",
    right: 8,
    top: 8,
    zIndex: 10,
  },
  tile: {
    position: "relative",
    width: "100%",
  },
});
