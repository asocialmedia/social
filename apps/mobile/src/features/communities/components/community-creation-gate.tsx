import { communityCreationProgress } from "@asm/ui/lib/community-creation-progress";
import { LinearGradient } from "expo-linear-gradient";
import { Flame, LockKeyhole } from "lucide-react-native";
import { Text, View } from "react-native";

import { ORANGE_GRADIENT, well3d } from "@/components/surface/recipes";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

import type { CommunityCreationQuota } from "../lib/communities-api";

export function CommunityCreationGate({
  quota,
}: {
  quota: CommunityCreationQuota;
}) {
  const { isDark, theme } = useAppTheme();
  const card = surface3d(isDark);
  const well = well3d(isDark);
  const { fraction, title, detail, remaining, allowance } =
    communityCreationProgress(quota);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={title}
      accessibilityValue={{
        min: 0,
        max: 100,
        now: Math.round(fraction * 100),
        text: [
          detail,
          remaining && `${remaining} to go`,
          `${quota.aura} aura`,
          allowance,
        ]
          .filter(Boolean)
          .join(", "),
      }}
      className="w-full gap-2 rounded-2xl border p-3"
      style={{
        backgroundColor: theme.cardBg,
        borderColor: card.border,
        boxShadow: card.shadows,
      }}
    >
      <View className="flex-row items-center gap-2">
        <LockKeyhole color="#f97316" size={16} />
        <Text
          className="font-sofiaProSoftBold flex-1 text-sm"
          style={{ color: theme.inputText }}
        >
          {title}
        </Text>
        <View className="flex-row items-center gap-1">
          <Flame color="#f97316" fill="#f97316" size={14} />
          <Text
            className="font-sofiaProSoftMed text-xs"
            style={{ color: theme.inputText }}
          >
            {quota.aura.toLocaleString("en-US")} aura
          </Text>
        </View>
      </View>
      {remaining ? (
        <View
          className="h-2 overflow-hidden rounded-full"
          style={{ backgroundColor: well.background, boxShadow: well.shadows }}
        >
          <LinearGradient
            colors={ORANGE_GRADIENT}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{
              height: "100%",
              borderRadius: 4,
              width: `${fraction * 100}%`,
            }}
          />
        </View>
      ) : null}
      <View className="flex-row flex-wrap items-center justify-between gap-x-2">
        <Text
          className="font-sofiaProSoft text-xs"
          style={{ color: theme.dividerText }}
        >
          {detail}
        </Text>
        {remaining ? (
          <Text
            className="font-sofiaProSoftMed text-xs"
            style={{ color: theme.inputText }}
          >
            {remaining} to go
          </Text>
        ) : null}
      </View>
      {allowance && (
        <Text
          className="font-sofiaProSoft text-xs"
          style={{ color: theme.dividerText }}
        >
          {allowance}
        </Text>
      )}
    </View>
  );
}
