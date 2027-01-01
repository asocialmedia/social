import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import {
  canBlurExplicitCover,
  coverPlaceholder,
  explicitCoverUrl,
  isPrivateCoverRequest,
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
      placeholder={coverPlaceholder(media.blurDataUrl)}
      uri={explicitCoverUrl(apiBase, media)}
    />
  );
}

// A keyed cover keeps an earlier load callback or session from unmasking a
// recycled tile. The full player and gallery remain outside this component.
function CoverStill({
  uri,
  placeholder,
}: {
  uri: string | null;
  placeholder: string | null;
}) {
  const [previewFailed, setPreviewFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [cookie, setCookie] = useState<string | null>(null);
  const preview = !previewFailed && placeholder;
  const source = preview || uri;
  const privateSource =
    !!source && !preview && isPrivateCoverRequest(source, getApiBaseUrl());
  useEffect(() => {
    if (!privateSource) {
      return;
    }
    let active = true;
    void (async () => {
      try {
        const session = await authClient.getCookie();
        if (active && session) {
          setCookie(session);
        }
      } catch {
        // Keep the opaque gradient on sign-out or a failed session read.
      }
    })();
    return () => {
      active = false;
    };
  }, [privateSource]);
  if (!source || (privateSource && !cookie)) {
    return null;
  }
  const android = Platform.OS === "android";
  return (
    <View style={[styles.sample, { opacity: ready ? 1 : 0 }]}>
      <View style={[StyleSheet.absoluteFill, android && styles.androidBlur]}>
        <Image
          key={source}
          accessibilityLabel=""
          autoplay={false}
          blurRadius={android ? 0 : 40}
          cachePolicy="none"
          contentFit="cover"
          onError={() => {
            setReady(false);
            setPreviewFailed(true);
          }}
          onLoad={(event) =>
            setReady(android || canBlurExplicitCover(event.source))
          }
          source={
            privateSource && cookie
              ? { uri: source, headers: { Cookie: cookie } }
              : { uri: source }
          }
          style={StyleSheet.absoluteFill}
          transition={0}
        />
      </View>
    </View>
  );
}

export function ConcealedImageCover({
  accessibilityLabel,
  uri,
  placeholder = null,
}: {
  accessibilityLabel?: string;
  uri: string | null;
  placeholder?: string | null;
}) {
  const { isDark } = useAppTheme();
  const { user } = useSessionContext();
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      pointerEvents="none"
      style={styles.frame}
    >
      <LinearGradient
        colors={
          isDark
            ? ["#413a52", "#735349", "#293746"]
            : ["#8b829f", "#c3987b", "#657f90"]
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.8 }}
        style={StyleSheet.absoluteFill}
      />
      {supportsExplicitBlur(Platform.OS, Platform.Version) &&
      (placeholder || uri) ? (
        <CoverStill
          key={JSON.stringify([user?.id, uri, placeholder])}
          placeholder={placeholder}
          uri={uri}
        />
      ) : null}
      <View style={styles.veil} />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  // Blur a sixteenth of the pixels, then enlarge the concealed result. The
  // overscan keeps the filter's transparent edge outside the rounded frame.
  sample: { width: "25%", height: "25%", transform: [{ scale: 5 }] },
  androidBlur: { filter: [{ blur: 7 }] },
  veil: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(12,14,21,0.35)" },
});
