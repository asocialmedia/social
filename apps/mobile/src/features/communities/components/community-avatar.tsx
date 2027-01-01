import { Image } from "expo-image";
import type { ImageProps } from "expo-image";
import type { ComponentType } from "react";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  getDefaultAvatar,
  resolveProfileImageUrl,
} from "@/features/home/components/profile-utils";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import type { CommunityData } from "../lib/communities-api";
import { resolveCommunityAccentColor } from "../lib/community-accents";

export function CommunityAvatar({
  ImageComponent = Image,
  community,
  size = 48,
  imageHeaders,
  apiBase = getApiBaseUrl(),
}: {
  ImageComponent?: ComponentType<ImageProps>;
  community: Pick<CommunityData, "accentColor" | "avatarUrl" | "name" | "slug">;
  size?: number;
  imageHeaders?: Record<string, string>;
  apiBase?: string;
}) {
  const { theme, isDark } = useAppTheme();
  const [failed, setFailed] = useState(false);
  const accent = resolveCommunityAccentColor(community.accentColor, isDark);
  const useDefault = failed || !community.avatarUrl;
  const uri = resolveProfileImageUrl(
    useDefault ? getDefaultAvatar(community.slug) : community.avatarUrl,
    apiBase
  );
  return (
    <View
      style={[
        styles.avatar,
        {
          backgroundColor: failed || !uri ? `${accent}33` : theme.cardBg,
          borderRadius: Math.min(12, size / 4),
          height: size,
          width: size,
        },
      ]}
    >
      {uri ? (
        <ImageComponent
          accessibilityLabel={`${community.name} community`}
          cachePolicy="memory-disk"
          contentFit="cover"
          onError={() => setFailed(true)}
          source={{ headers: useDefault ? undefined : imageHeaders, uri }}
          style={styles.image}
        />
      ) : (
        <Text
          style={[styles.initial, { color: accent, fontSize: size * 0.375 }]}
        >
          {(community.name[0] ?? "a").toUpperCase()}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    justifyContent: "center",
    overflow: "hidden",
  },
  image: { height: "100%", width: "100%" },
  initial: { fontFamily: "SofiaProBold", fontSize: 18 },
});
