import {
  Maximize,
  Minimize,
  Pause,
  Play,
  Speech,
  Subtitles,
  Volume2,
  VolumeX,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  NAV_ACTIVE_DARK,
  NAV_PRESSED_DARK,
} from "@/components/surface/navigation-pill";
import { panel3d } from "@/components/surface/recipes";
import { SeekBar } from "@/features/gusts/components/gust-seek-bar";
import type { PlaybackClock } from "@/features/gusts/lib/playback-clock";

import type { VideoHandle, VideoSnapshot } from "./post-media-screen";

const panel = panel3d(true);
const idleColor = "rgba(255,255,255,0.85)";

function DockButton({
  active = false,
  icon: Icon,
  label,
  onPress,
  text,
}: {
  active?: boolean;
  icon?: LucideIcon;
  label: string;
  onPress: () => void;
  text?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={styles.button}
    >
      {({ pressed }) => {
        let tone;
        if (active) {
          tone = NAV_ACTIVE_DARK;
        } else if (pressed) {
          tone = NAV_PRESSED_DARK;
        }
        const color = tone?.color ?? idleColor;
        return (
          <View style={styles.icon}>
            {tone ? (
              <Gradient3D
                colors={tone.tint}
                shadows={tone.shadows}
                radius={12}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            {Icon ? (
              <Icon color={color} size={20} />
            ) : (
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[styles.speed, { color }]}
              >
                {text}
              </Text>
            )}
          </View>
        );
      }}
    </Pressable>
  );
}

function Timeline({
  clock,
  duration,
  video,
}: {
  clock: PlaybackClock;
  duration: number;
  video: VideoHandle | null;
}) {
  const seconds = useSyncExternalStore(clock.subscribe, clock.get, clock.get);
  return (
    <SeekBar
      inline
      duration={duration}
      progress={duration > 0 ? seconds / duration : 0}
      onSeek={(time) => video?.seek(time, false)}
    />
  );
}

export function MediaPlaybackDock({
  fullscreen = false,
  captionsEnabled,
  isMuted,
  showTextControls,
  onToggleCaptions,
  onToggleTranscript,
  showTranscript,
  snapshot,
  video,
}: {
  fullscreen?: boolean;
  captionsEnabled?: boolean;
  isMuted: boolean;
  showTextControls: boolean;
  onToggleCaptions?: () => void;
  onToggleTranscript?: () => void;
  showTranscript?: boolean;
  snapshot: VideoSnapshot;
  video: VideoHandle | null;
}) {
  return (
    <View style={styles.container}>
      <Timeline
        clock={snapshot.clock}
        duration={snapshot.duration}
        video={video}
      />
      <View style={styles.controls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={snapshot.playing ? "Pause video" : "Play video"}
          onPress={() => video?.togglePlay()}
          style={({ pressed }) => [
            styles.playButton,
            pressed && styles.playPressed,
          ]}
        >
          {snapshot.playing ? (
            <Pause size={22} color="white" fill="white" />
          ) : (
            <Play
              size={22}
              color="white"
              fill="white"
              style={styles.playIcon}
            />
          )}
        </Pressable>
        <View style={styles.dock}>
          <DockButton
            active={!isMuted}
            label={isMuted ? "Unmute" : "Mute"}
            icon={isMuted ? VolumeX : Volume2}
            onPress={() => video?.toggleMute()}
          />
          <DockButton
            active={snapshot.rate !== 1}
            label={`Playback speed, ${snapshot.rate}x`}
            text={`${snapshot.rate}×`}
            onPress={() => video?.cycleSpeed()}
          />
          {showTextControls && onToggleCaptions && onToggleTranscript ? (
            <>
              <DockButton
                active={captionsEnabled}
                label={captionsEnabled ? "Disable captions" : "Enable captions"}
                icon={Subtitles}
                onPress={onToggleCaptions}
              />
              <DockButton
                active={showTranscript}
                label={showTranscript ? "Hide transcript" : "Transcript"}
                icon={Speech}
                onPress={onToggleTranscript}
              />
            </>
          ) : null}
          <DockButton
            label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            icon={fullscreen ? Minimize : Maximize}
            onPress={() => video?.enterFullscreen()}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: "100%", maxWidth: 520, alignSelf: "center" },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  playButton: {
    alignItems: "center",
    justifyContent: "center",
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "#f66b15",
    borderWidth: 1.5,
    borderColor: "#b54400",
    boxShadow:
      "inset 0 0 0 1.5px #ffb359, inset 0 2px 2px rgba(255, 255, 255, 0.65), inset 0 -4px 5px rgba(159, 48, 0, 0.35), 0 2px 0 #842b00, 0 3px 5px rgba(0, 0, 0, 0.24)",
  },
  playPressed: {
    backgroundColor: "#d44a00",
    transform: [{ translateY: 1 }, { scale: 0.96 }],
    boxShadow:
      "inset 0 0 0 1.5px #ff9e42, inset 0 3px 5px rgba(128, 40, 0, 0.45)",
  },
  playIcon: { marginLeft: 2 },
  dock: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 16,
    backgroundColor: panel.background,
    borderColor: panel.border,
    borderWidth: 1,
    boxShadow: panel.shadows,
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  button: {
    alignItems: "center",
    justifyContent: "center",
    width: 48,
    flexShrink: 1,
    height: 44,
  },
  icon: {
    height: 40,
    width: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  speed: {
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
});
