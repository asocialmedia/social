import { useRouter } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { BlueskyIcon } from "@/features/feed/components/bluesky-icon";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function ExternalFollowingCard() {
  const router = useRouter();
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => router.push("/external-following")}
    >
      <SettingsCard
        style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
      >
        <BlueskyIcon size={24} />
        <View className="flex-1 gap-1">
          <Text
            style={{
              color: theme.inputText,
              fontFamily: "SofiaProBold",
              fontSize: 16,
            }}
          >
            Bluesky follows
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
