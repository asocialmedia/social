import { profileCover } from "@asm/ui/lib/profile-cover";
import { Image } from "expo-image";
import { useState } from "react";
import { StyleSheet } from "react-native";
import { SvgXml } from "react-native-svg";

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
    return <SvgXml width="100%" height="100%" xml={profileCover} />;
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
