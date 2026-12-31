import { Globe } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";

import { metaChip } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

import { MastodonIcon } from "./mastodon-icon";

export function MastodonRepliesHeader({ count }: { count: number }) {
  const { theme, isDark } = useAppTheme();
  const chip = metaChip(isDark);
  const label = count === 1 ? "Mastodon reply" : "Mastodon replies";
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={`${count} public ${label}`}
      className="mx-4 mt-2 flex-row flex-wrap items-center gap-2 pb-3"
      style={{
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.cardBorder,
      }}
    >
      <MastodonIcon size={20} />
      <Text
        className="font-sofiaProSoftBold text-[15px]"
        style={{ color: theme.inputText }}
      >
        {label}
      </Text>
      <View
        className="min-w-6 items-center rounded-full border px-1.5 py-0.5"
        style={{
          backgroundColor: isDark ? "#302b49" : "#eeeaff",
          borderColor: isDark ? "#514673" : "#d6cffb",
          boxShadow: chip.shadows,
        }}
      >
        <Text
          className="font-sofiaProSoftBold text-xs"
          style={{ color: isDark ? "#d0c7ff" : "#5136bd" }}
        >
          {count}
        </Text>
      </View>
      <View className="ml-auto flex-row items-center gap-1">
        <Globe color={theme.dividerText} size={13} />
        <Text
          className="font-sofiaProSoft text-[13px]"
          style={{ color: theme.dividerText }}
        >
          Public
        </Text>
      </View>
    </View>
  );
}
