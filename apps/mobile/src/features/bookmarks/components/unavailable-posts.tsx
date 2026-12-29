import type { unavailablePostDetails } from "@asm/protocols/discovery";
import { RefreshCw, X } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { blueskySurfaceShadows } from "@/components/surface/recipes";
import { BlueskyIcon } from "@/features/feed/components/bluesky-icon";
import { MastodonIcon } from "@/features/feed/components/mastodon-icon";
import { useAppTheme } from "@/theme";

const glass = {
  backgroundColor: "rgba(255,255,255,0.13)",
  borderWidth: 1,
  borderColor: "rgba(255,255,255,0.32)",
  boxShadow:
    "inset 0 1px 1px rgba(255,255,255,0.32), inset 0 -1px 2px rgba(0,25,70,0.16), 0 1px 2px rgba(0,30,80,0.18)",
};

export function UnavailablePosts({
  notice,
  retrying,
  onRetry,
  onDismiss,
}: {
  notice: NonNullable<ReturnType<typeof unavailablePostDetails>>;
  retrying: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { isDark } = useAppTheme();
  const { bluesky, mastodon } = notice;
  const ink = bluesky ? "#0751b9" : "#5030b8";
  const singleGradient = bluesky
    ? (["#0872df", ink] as const)
    : (["#6051ea", ink] as const);
  return (
    <Gradient3D
      radius={16}
      direction="horizontal"
      colors={bluesky && mastodon ? ["#0967ce", "#593acb"] : singleGradient}
      shadows={blueskySurfaceShadows(isDark, bluesky ? "bluesky" : "mastodon")}
      style={{
        margin: 12,
        padding: 14,
        gap: 12,
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
      }}
    >
      <View
        accessibilityLiveRegion="polite"
        accessible
        accessibilityLabel={notice.message}
        style={{ flexBasis: 224, flexGrow: 1, flexShrink: 1, gap: 8 }}
      >
        {Object.entries({ bluesky, mastodon }).map(([provider, message]) =>
          message ? (
            <View key={provider} className="flex-row items-center gap-3">
              <View
                className="size-9 items-center justify-center rounded-xl"
                style={glass}
              >
                {provider === "bluesky" ? (
                  <BlueskyIcon color="#fff" size={20} />
                ) : (
                  <MastodonIcon reversed size={20} />
                )}
              </View>
              <Text className="font-sofiaProSoftBold flex-1 text-sm text-white">
                {message}
              </Text>
            </View>
          ) : null
        )}
      </View>
      <View className="ml-auto flex-row items-center gap-3">
        <Pressable
          accessibilityRole="button"
          disabled={retrying}
          accessibilityState={{ busy: retrying }}
          onPress={onRetry}
          hitSlop={4}
        >
          <Gradient3D
            radius={12}
            colors={["#fff", "#eaf2fd"]}
            shadows="inset 0 1px 2px #fff, 0 0 0 1px rgba(7,88,191,0.25), 0 2px 4px rgba(0,50,150,0.22)"
            style={{
              flexDirection: "row",
              gap: 8,
              minHeight: 40,
              paddingHorizontal: 16,
              alignItems: "center",
            }}
          >
            <RefreshCw color={ink} size={16} />
            <Text
              className="font-sofiaProSoftBold text-sm"
              style={{ color: ink }}
            >
              {retrying ? "Retrying…" : "Retry"}
            </Text>
          </Gradient3D>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          onPress={onDismiss}
          hitSlop={4}
          className="size-10 items-center justify-center rounded-full"
          style={glass}
        >
          <X color="#fff" size={16} />
        </Pressable>
      </View>
    </Gradient3D>
  );
}
