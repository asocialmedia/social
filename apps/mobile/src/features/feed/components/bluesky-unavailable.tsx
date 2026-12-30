import { RotateCw } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { blueskySurfaceShadows } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

import { ExternalSourceIcon } from "./mastodon-icon";

export function BlueskyUnavailable({
  message,
  onRetry,
  onOpen,
  retrying = false,
  source = "bluesky",
}: {
  message?: string;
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
      radius={13}
      shadows={blueskySurfaceShadows(isDark, source)}
    >
      <ExternalSourceIcon source={source} reversed size={24} />
      <View style={styles.body} accessibilityLiveRegion="polite">
        <Text style={styles.title}>{provider} post unavailable</Text>
        <Text style={styles.message}>
          {retrying
            ? "Checking the original…"
            : (message ??
              (onRetry
                ? "Couldn’t load the original."
                : "It may have been removed or made private."))}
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
          hitSlop={7}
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
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  body: { flex: 1, gap: 2 },
  title: { fontFamily: "SofiaProBold", fontSize: 14, color: "white" },
  message: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 15,
    color: "white",
  },
  action: {
    alignItems: "center",
    justifyContent: "center",
    height: 32,
    minWidth: 32,
    paddingHorizontal: 8,
    backgroundColor: "#f5faff",
    borderRadius: 10,
    boxShadow:
      "inset 0 0 0 1px white, 0 0 0 1px rgba(3,55,130,0.55), 0 1px 2px rgba(0,40,100,0.3)",
  },
  link: { fontFamily: "SofiaProBold", fontSize: 12, color: "#0866df" },
});
