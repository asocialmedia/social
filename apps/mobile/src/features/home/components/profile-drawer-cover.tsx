import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useState } from "react";
import { StyleSheet } from "react-native";

import { ORANGE_GRADIENT } from "@/components/surface/recipes";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { getApiBaseUrl } from "@/lib/network/api-env";

import { resolveProfileImageUrl } from "./profile-utils";

export function ProfileDrawerCover({
  bannerUrl,
}: {
  bannerUrl: string | null;
}) {
  const uri = resolveProfileImageUrl(bannerUrl, getApiBaseUrl());
  const [failedUri, setFailedUri] = useState<string | null>(null);
  if (!uri || uri === failedUri) {
    return (
      <LinearGradient
        colors={ORANGE_GRADIENT}
        style={StyleSheet.absoluteFill}
      />
    );
  }
  return (
    <Image
      source={{ uri }}
      recyclingKey={uri}
      cachePolicy={imageCachePolicy(uri)}
      contentFit="cover"
      style={StyleSheet.absoluteFill}
      onError={() => setFailedUri(uri)}
    />
  );
}
