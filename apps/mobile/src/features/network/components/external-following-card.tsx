import { FontAwesome6 } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function ExternalFollowingCard({
  embedded = false,
  source = "bluesky",
}: {
  embedded?: boolean;
  source?: "bluesky" | "mastodon";
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  if (embedded && source === "bluesky") {
    return (
      <Pressable
        accessibilityRole="link"
        onPress={() => router.push("/external-following")}
        style={({ pressed }) => [
          styles.embedded,
          pressed ? styles.embeddedPressed : null,
        ]}
      >
        <View style={styles.embeddedIcon}>
          <FontAwesome6 color="#ffffff" name="bluesky" size={16} />
        </View>
        <View style={styles.embeddedBody}>
          <Text style={styles.embeddedTitle}>Bluesky follows</Text>
          <Text style={styles.embeddedSubtitle}>
            Manage accounts you follow in ASM
          </Text>
        </View>
        <ChevronRight color="rgba(255,255,255,0.85)" size={18} />
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() =>
        router.push({ pathname: "/external-following", params: { source } })
      }
    >
      <SettingsCard
        style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
      >
        <ExternalSourceIcon source={source} size={24} />
        <View className="flex-1 gap-1">
          <Text
            style={{
              color: theme.inputText,
              fontFamily: "SofiaProBold",
              fontSize: 16,
            }}
          >
            {source === "mastodon" ? "Mastodon" : "Bluesky"} follows
          </Text>
          <Text
            style={{
              color: theme.dividerText,
              fontFamily: "SofiaProReg",
              fontSize: 13,
            }}
          >
            Manage accounts you follow in ASM
          </Text>
        </View>
        <ChevronRight size={18} color={theme.dividerText} />
      </SettingsCard>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  embedded: {
    alignItems: "center",
    flexDirection: "row",
    gap: 14,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  embeddedBody: { flex: 1, gap: 1, minWidth: 0 },
  embeddedIcon: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.18)",
    borderCurve: "continuous",
    borderRadius: 12,
    boxShadow: "inset 0 1px 1px rgba(255,255,255,0.45)",
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  embeddedPressed: {
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  embeddedSubtitle: {
    color: "rgba(255,255,255,0.8)",
    fontFamily: "SofiaProReg",
    fontSize: 12,
  },
  embeddedTitle: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
  },
});
