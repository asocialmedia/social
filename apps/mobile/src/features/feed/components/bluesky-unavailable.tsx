import { RotateCw } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { blueskySurfaceShadows } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

import { ExternalSourceIcon } from "./mastodon-icon";

export function BlueskyUnavailable({
  onRetry,
  onOpen,
  retrying = false,
  source = "bluesky",
}: {
  onRetry?: () => void;
  onOpen?: () => void;
  retrying?: boolean;
  source?: "mastodon" | "bluesky";
}) {
  const { isDark } = useAppTheme();
  const mastodon = source === "mastodon";
  const provider = mastodon ? "Mastodon" : "Bluesky";
  const accent = mastodon ? "#563acc" : "#0866df";
  return (
    <Gradient3D
      colors={[mastodon ? "#6364ff" : "#159dff", accent]}
      style={styles.card}
      radius={16}
      shadows={blueskySurfaceShadows(isDark, source)}
    >
      <View pointerEvents="none" style={styles.lip} />
      <ExternalSourceIcon source={source} reversed size={32} />
      <View style={styles.body} accessibilityLiveRegion="polite">
        <Text style={styles.title}>{provider} post unavailable</Text>
        <Text style={styles.message}>
          {onRetry
            ? "We couldn’t load the original post. Please try again."
            : "The original may have been removed or made private."}
        </Text>
      </View>
      {onRetry || onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            onRetry ? `Retry loading ${provider} post` : "Discussion"
          }
          accessibilityState={{ busy: retrying, disabled: retrying }}
          disabled={retrying}
          hitSlop={5}
          onPress={(event) => {
            event.stopPropagation();
            (onRetry ?? onOpen)?.();
          }}
          style={({ pressed }) => [
            styles.action,
            { opacity: pressed || retrying ? 0.75 : 1 },
          ]}
        >
          {onRetry ? (
            <RotateCw size={16} color={accent} />
          ) : (
            <Text style={[styles.link, { color: accent }]}>Discussion</Text>
          )}
        </Pressable>
      ) : null}
    </Gradient3D>
  );
}
const styles = StyleSheet.create({
  card: {
    borderColor: "rgba(255,255,255,0.9)",
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
  },
  lip: {
    position: "absolute",
    inset: 3,
    borderRadius: 13,
    borderColor: "rgba(255,255,255,0.4)",
    borderWidth: 1,
  },
  body: { flex: 1, gap: 4 },
  title: { fontFamily: "SofiaProBold", fontSize: 14, color: "white" },
  message: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 17,
    color: "white",
  },
  action: {
    alignItems: "center",
    justifyContent: "center",
    height: 36,
    minWidth: 36,
    paddingHorizontal: 10,
    backgroundColor: "#f5faff",
    borderRadius: 12,
    boxShadow:
      "inset 0 0 0 1px white, 0 0 0 1px rgba(3,55,130,0.55), 0 1px 2px rgba(0,40,100,0.3)",
  },
  link: { fontFamily: "SofiaProBold", fontSize: 12, color: "#0866df" },
});
