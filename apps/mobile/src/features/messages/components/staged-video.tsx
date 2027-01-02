import { Image } from "expo-image";
import type { VideoThumbnail } from "expo-video";
import { Play } from "lucide-react-native";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { videoTime } from "../lib/message-image-source";
import { queueVideoFrame } from "../lib/queue-video-frame";

export function StagedVideo({
  uri,
  name,
  durationMs,
}: {
  uri: string;
  name: string;
  durationMs?: number | null;
}) {
  const [frame, setFrame] = useState<VideoThumbnail>();
  const duration = videoTime((durationMs ?? 0) / 1000);
  useEffect(() => {
    let active = true;
    void queueVideoFrame(uri, () => active, setFrame);
    return () => {
      active = false;
    };
  }, [uri]);

  return (
    <View
      accessible
      accessibilityLabel={`Video, ${name}${duration ? `, ${duration}` : ""}`}
      className="flex-1 items-center justify-center bg-neutral-800"
    >
      {frame ? (
        <Image
          source={frame}
          cachePolicy="none"
          contentFit="cover"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View className="absolute bottom-1 left-1 flex-row items-center gap-1 rounded-full bg-black/70 px-2 py-1">
        <Play size={12} color="white" fill="white" />
        <Text className="font-sofiaProSoftMed text-[11px] text-white">
          {duration ?? "Video"}
        </Text>
      </View>
    </View>
  );
}
