import { Image } from "expo-image";
import { AudioLines, ImageIcon, Play } from "lucide-react-native";
import { memo, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { FeedMedia } from "@/features/feed/lib/feed-types";
import {
  isAudioMedia,
  isGifMedia,
  isVideoMedia,
} from "@/features/feed/lib/media-url";
import { imageCachePolicy } from "@/lib/cache/image-cache";

import {
  filmstripOffset,
  scrubPage,
  THUMBNAIL_STEP,
  thumbnailUrl,
} from "../lib/media-filmstrip";

interface FilmstripProps {
  apiBase: string;
  currentIndex: number;
  media: FeedMedia[];
  onSelect: (index: number) => void;
  progress: SharedValue<number>;
}

function Thumbnail({
  apiBase,
  count,
  index,
  item,
  onSelect,
  progress,
  selected,
}: Pick<FilmstripProps, "apiBase" | "onSelect" | "progress"> & {
  count: number;
  index: number;
  item: FeedMedia;
  selected: boolean;
}) {
  const uri = thumbnailUrl(apiBase, item);
  const [failed, setFailed] = useState<string>();
  const video = isVideoMedia(item);
  const Fallback = isAudioMedia(item) ? AudioLines : ImageIcon;
  const shade = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.abs(progress.get() - index)) * 0.48,
  }));
  const ring = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - Math.abs(progress.get() - index)),
  }));
  return (
    <Pressable
      accessibilityLabel={`Media ${index + 1} of ${count}`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => onSelect(index)}
      style={styles.target}
    >
      <View pointerEvents="none" style={styles.tile}>
        {uri && uri !== failed ? (
          <Image
            autoplay={false}
            cachePolicy={imageCachePolicy(uri, isGifMedia(item))}
            contentFit="cover"
            onError={() => setFailed(uri)}
            priority="low"
            source={{ uri }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {video ? <Play color="white" fill="white" size={16} /> : null}
        {!video && (!uri || uri === failed) ? (
          <Fallback color="white" size={18} />
        ) : null}
        <Animated.View style={[StyleSheet.absoluteFill, styles.shade, shade]} />
        <Animated.View style={[StyleSheet.absoluteFill, styles.ring, ring]} />
      </View>
    </Pressable>
  );
}

export const MediaFilmstrip = memo(
  ({ apiBase, currentIndex, media, onSelect, progress }: FilmstripProps) => {
    const count = media.length;
    const origin = useSharedValue(currentIndex);
    const track = useAnimatedStyle(() => ({
      transform: [{ translateX: filmstripOffset(progress.get()) }],
    }));
    const scrub = useMemo(
      () =>
        // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a factory.
        Gesture.Pan()
          .activeOffsetX([-6, 6])
          .failOffsetY([-10, 10])
          .onStart(() => {
            origin.set(progress.get());
          })
          .onUpdate((event) => {
            progress.set(scrubPage(origin.get(), event.translationX, count));
          })
          .onEnd((_, success) => {
            const next = success ? Math.round(progress.get()) : currentIndex;
            progress.set(withTiming(next, { duration: 150 }));
            if (next !== currentIndex) {
              scheduleOnRN(onSelect, next);
            }
          }),
      [count, currentIndex, onSelect, origin, progress]
    );
    return (
      <View pointerEvents="box-none" style={styles.viewport}>
        <GestureDetector gesture={scrub}>
          <Animated.View
            style={[styles.track, { width: count * THUMBNAIL_STEP }, track]}
          >
            {media.map((item, index) => (
              <Thumbnail
                key={item.id}
                apiBase={apiBase}
                count={count}
                index={index}
                item={item}
                onSelect={onSelect}
                progress={progress}
                selected={index === currentIndex}
              />
            ))}
          </Animated.View>
        </GestureDetector>
      </View>
    );
  }
);

MediaFilmstrip.displayName = "MediaFilmstrip";

const styles = StyleSheet.create({
  viewport: { height: THUMBNAIL_STEP, overflow: "hidden", marginBottom: 10 },
  track: { flexDirection: "row", position: "absolute", left: "50%" },
  target: {
    width: THUMBNAIL_STEP,
    height: THUMBNAIL_STEP,
    alignItems: "center",
    justifyContent: "center",
  },
  tile: {
    width: 44,
    height: 44,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "#30343b",
    alignItems: "center",
    justifyContent: "center",
  },
  shade: { backgroundColor: "#000000" },
  ring: { borderWidth: 2.5, borderColor: "#ffffff", borderRadius: 10 },
});
