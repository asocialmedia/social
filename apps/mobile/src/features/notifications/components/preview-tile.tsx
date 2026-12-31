import type { NotificationPreview } from "@asm/notifications/shared";
import { previewImagePath } from "@asm/notifications/shared";
import { Image } from "expo-image";
import { Play } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";

import {
  messageImageSource,
  MESSAGE_IMAGE_CACHE_POLICY,
} from "@/features/messages/lib/message-image-source";
import {
  AVATAR_RING_SHADOWS,
  AVATAR_RING_SHADOWS_DARK,
  useAppTheme,
} from "@/theme";

export interface NotificationMediaAuth {
  apiBase: string;
  cookie: string;
  viewerId: string;
}

export function PreviewTile({
  auth,
  media,
}: {
  auth: NotificationMediaAuth | null;
  media: NonNullable<NotificationPreview["media"]>;
}) {
  const { theme, isDark } = useAppTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 365 || fontScale > 1.25;
  // Retire a failed request only until the next authenticated page arrives.
  const [failed, setFailed] = useState<{
    auth: NotificationMediaAuth;
    path: string;
  } | null>(null);
  const path = previewImagePath(media);
  if (!path || !auth || (failed?.auth === auth && failed.path === path)) {
    return null;
  }
  const { source, privateMedia } = messageImageSource(
    path,
    auth.apiBase,
    auth.viewerId,
    auth.cookie
  );
  if (!privateMedia || !source?.cacheKey) {
    return null;
  }
  const size = compact ? 46 : 62;
  return (
    <View
      style={{
        width: width > 650 ? 108 : size,
        height: width > 650 ? 76 : size,
        borderRadius: 12,
        backgroundColor: theme.cardBg,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Image
        source={source}
        cachePolicy={MESSAGE_IMAGE_CACHE_POLICY}
        contentFit="cover"
        recyclingKey={source.cacheKey}
        style={StyleSheet.absoluteFill}
        onError={() => setFailed({ auth, path })}
      />
      {media.type === "VIDEO" && (
        <View style={styles.play}>
          <Play color="white" size={14} fill="white" />
        </View>
      )}
      {media.count > 1 && <Text style={styles.count}>+{media.count - 1}</Text>}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: 12,
            boxShadow: isDark ? AVATAR_RING_SHADOWS_DARK : AVATAR_RING_SHADOWS,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  count: {
    position: "absolute",
    bottom: 4,
    right: 4,
    color: "#fff",
    backgroundColor: "rgba(0,0,0,0.7)",
    paddingHorizontal: 5,
    borderRadius: 5,
    fontSize: 11,
    fontFamily: "SofiaProBold",
  },
  play: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.55)",
    paddingLeft: 2,
  },
});
