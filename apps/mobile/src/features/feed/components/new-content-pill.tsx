import { BlurView } from "expo-blur";
import type { BlurViewProps } from "expo-blur";
import { Image } from "expo-image";
import { ArrowUp, UserRound } from "lucide-react-native";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { RAIL_ACTIVE, RAIL_BUTTON } from "@/components/surface/recipes";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { getApiBaseUrl } from "@/lib/network/api-env";

import {
  bskyAvatarForSize,
  resolveAvatarWithFallback,
} from "../../home/components/profile-utils";
import { newContentLabel } from "../lib/new-content-label";
import { FeedGlass } from "./feed-viewport";

const PILL = {
  colors: [RAIL_BUTTON.background, RAIL_BUTTON.background],
  color: RAIL_BUTTON.color,
  shadows: RAIL_BUTTON.shadows,
} as const;

const RAIL_PRESSED = {
  colors: ["rgba(40, 44, 54, 0.6)", "rgba(40, 44, 54, 0.6)"],
  color: "#ffffff",
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.35), inset 0 1.5px 2px rgba(255, 255, 255, 0.25), 0 0 0 1px rgba(0, 0, 0, 0.4), 0 1px 2px rgba(0, 0, 0, 0.3), 0 4px 10px rgba(0, 0, 0, 0.3)",
} as const;

export interface PillAuthor {
  avatarUrl?: string | null;
  id: string;
  username?: string | null;
}

export interface NewContentPillProps {
  authors: PillAuthor[];
  background?: string;
  blurTarget?: BlurViewProps["blurTarget"];
  count: number;
  floating?: boolean;
  ranked?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}

const avatarFills = ["#ffca91", "#b8c8ff", "#9ce0d0"];

// Paint the fallback locally. Keep it behind the image until the native view
// displays the matching URI, including while a recycled image is decoding.
function PillAvatar({
  apiBase,
  author,
  index,
}: {
  apiBase: string;
  author: PillAuthor;
  index: number;
}) {
  const [displayedUri, setDisplayedUri] = useState<string | null>(null);
  const uri = bskyAvatarForSize(
    resolveAvatarWithFallback(author.avatarUrl, apiBase, author.id),
    26
  );
  const initial = author.username?.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase();
  return (
    <View
      aria-hidden
      style={[
        styles.stackAvatar,
        { backgroundColor: avatarFills[index] },
        index === 0 && styles.stackFirst,
      ]}
    >
      {displayedUri !== uri &&
        (initial ? (
          <Text allowFontScaling={false} style={styles.initial}>
            {initial}
          </Text>
        ) : (
          <UserRound color="#22252e" size={14} />
        ))}
      <Image
        cachePolicy={imageCachePolicy(uri)}
        contentFit="cover"
        recyclingKey={uri}
        onDisplay={() => setDisplayedUri(uri)}
        onError={() => setDisplayedUri(null)}
        source={{ uri }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

export function NewContentPill({
  authors,
  background,
  blurTarget,
  count,
  floating = true,
  ranked = false,
  onPress,
  style,
}: NewContentPillProps) {
  if (count <= 0) {
    return null;
  }
  const apiBase = getApiBaseUrl();
  const label = newContentLabel(count, "post", ranked);
  return (
    <View
      pointerEvents="box-none"
      style={[floating ? styles.float : styles.inline, style]}
    >
      <Pressable
        accessibilityLabel={`Show ${label}`}
        accessibilityRole="button"
        android_ripple={{ color: "rgba(255,255,255,0.2)", foreground: true }}
        style={{ borderRadius: 9999, overflow: "hidden" }}
        hitSlop={{ top: 4, bottom: 4 }}
        onPress={onPress}
      >
        {({ pressed }) => {
          const recipe = pressed ? RAIL_PRESSED : PILL;
          return (
            <>
              {(Platform.OS !== "android" ||
                (Platform.Version >= 31 && blurTarget)) && (
                <View
                  pointerEvents="none"
                  style={[
                    styles.glass,
                    Platform.OS === "android" && {
                      backgroundColor: background,
                    },
                  ]}
                >
                  {FeedGlass ? (
                    <FeedGlass style={StyleSheet.absoluteFill} />
                  ) : (
                    <BlurView
                      blurMethod="dimezisBlurViewSdk31Plus"
                      blurTarget={blurTarget}
                      blurReductionFactor={1}
                      intensity={Platform.OS === "android" ? 20 : 40}
                      tint="default"
                      style={StyleSheet.absoluteFill}
                    />
                  )}
                </View>
              )}
              <View renderToHardwareTextureAndroid>
                <Gradient3D
                  colors={recipe.colors}
                  shadows={recipe.shadows}
                  style={styles.pill}
                >
                  {authors.length > 0 ? (
                    <View style={styles.stack}>
                      {authors.slice(0, 3).map((author, index) => (
                        <PillAvatar
                          apiBase={apiBase}
                          author={author}
                          index={index}
                          key={author.id}
                        />
                      ))}
                    </View>
                  ) : null}
                  <Text style={[styles.label, { color: recipe.color }]}>
                    {label}
                  </Text>
                  <Gradient3D
                    colors={RAIL_ACTIVE.orange.colors}
                    shadows={RAIL_ACTIVE.orange.shadows}
                    style={styles.arrow}
                  >
                    <ArrowUp color="#fff" size={15} strokeWidth={2.5} />
                  </Gradient3D>
                </Gradient3D>
              </View>
            </>
          );
        }}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  glass: { ...StyleSheet.absoluteFill, borderRadius: 9999, overflow: "hidden" },
  arrow: { width: 22, height: 22 },
  float: {
    alignItems: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 12,
    zIndex: 5,
  },
  inline: {
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
    includeFontPadding: false,
    lineHeight: 20,
    flexShrink: 1,
  },
  pill: {
    flexDirection: "row",
    gap: 8,
    minHeight: 40,
    paddingLeft: 10,
    paddingRight: 9,
    paddingVertical: 6,
  },
  stack: {
    flexDirection: "row",
  },
  stackAvatar: {
    alignItems: "center",
    borderColor: "#2a2d35",
    borderRadius: 9,
    borderWidth: 1.5,
    height: 26,
    justifyContent: "center",
    marginLeft: -6,
    overflow: "hidden",
    width: 26,
  },
  initial: {
    color: "#22252e",
    fontFamily: "SofiaProBold",
    fontSize: 13,
    includeFontPadding: false,
  },
  stackFirst: {
    marginLeft: 0,
  },
});
