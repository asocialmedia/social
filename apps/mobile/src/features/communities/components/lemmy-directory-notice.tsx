import { Image } from "expo-image";
import { Text, View, useWindowDimensions } from "react-native";

import errorImage from "@/assets/images/error.png";
import {
  SettingsButton,
  SettingsCard,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { COMMUNITY_PAGE_GUTTER } from "../lib/community-discovery";

export function LemmyDirectoryNotice({
  hasMatches,
  loading,
  onRetry,
  unavailable,
}: {
  hasMatches: boolean;
  loading: boolean;
  onRetry: () => void;
  unavailable: boolean;
}) {
  const { theme } = useAppTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 440;
  const retry = (
    <SettingsButton
      label={loading ? "Retrying…" : "Retry"}
      size="sm"
      disabled={loading}
      onPress={onRetry}
    />
  );
  let description = "You can still browse the Lemmy communities below.";
  if (unavailable) {
    description = "Try again in a moment.";
  } else if (!hasMatches) {
    description = "Retry to check for more matches.";
  }
  return (
    <SettingsCard
      padded={false}
      style={{ marginHorizontal: COMMUNITY_PAGE_GUTTER, marginBottom: 16 }}
    >
      <View className="flex-row items-center gap-3 p-3">
        <Image
          contentFit="contain"
          source={errorImage}
          style={{ width: 44, height: 44 }}
        />
        <View className="min-w-0 flex-1 gap-1">
          <Text
            accessibilityRole="alert"
            className="font-sofiaProSoftBold text-sm"
            style={{ color: theme.inputText }}
          >
            {unavailable
              ? "Lemmy is unavailable"
              : "Some communities didn’t load"}
          </Text>
          <Text
            className="font-sofiaProSoft text-[13px] leading-[18px]"
            style={{ color: theme.dividerText }}
          >
            {description}
          </Text>
          {compact ? <View className="mt-1 self-start">{retry}</View> : null}
        </View>
        {compact ? null : retry}
      </View>
    </SettingsCard>
  );
}
