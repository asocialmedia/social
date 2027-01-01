import { Image } from "expo-image";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { imageCachePolicy } from "@/lib/cache/image-cache";
import { useAppTheme } from "@/theme";

import {
  canBlurExplicitCover,
  explicitCoverUrl,
  supportsExplicitBlur,
} from "../lib/explicit-cover";
import type { FeedMedia } from "../lib/feed-types";

export function ConcealedMediaCover({
  accessibilityLabel,
  apiBase,
  media,
}: {
  accessibilityLabel?: string;
  apiBase: string;
  media: FeedMedia;
}) {
  return (
    <ConcealedImageCover
      accessibilityLabel={accessibilityLabel}
      uri={explicitCoverUrl(apiBase, media)}
    />
  );
}

export function ConcealedImageCover({
  accessibilityLabel,
  uri,
}: {
  accessibilityLabel?: string;
  uri: string | null;
}) {
  const { theme } = useAppTheme();
  const [staticUri, setStaticUri] = useState<string | null>(null);
  const supported = supportsExplicitBlur(Platform.OS, Platform.Version);
  const viewBlur = Platform.OS === "android" && supported;
  const ready = supported && Boolean(uri) && staticUri === uri;
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.containerBg }]}
    >
      {uri && supported ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { opacity: ready ? 0.6 : 0 },
            viewBlur ? { filter: [{ blur: 24 }] } : null,
          ]}
        >
          <Image
            accessibilityLabel=""
            autoplay={false}
            blurRadius={viewBlur ? 0 : 40}
            cachePolicy={imageCachePolicy(uri)}
            contentFit="cover"
            onLoad={(event) =>
              setStaticUri(
                viewBlur || canBlurExplicitCover(event.source) ? uri : null
              )
            }
            source={{ uri }}
            style={[StyleSheet.absoluteFill, { transform: [{ scale: 1.05 }] }]}
          />
        </View>
      ) : null}
    </View>
  );
}
