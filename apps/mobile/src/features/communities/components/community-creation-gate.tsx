import { communityCreationProgress } from "@asm/ui/lib/community-creation-progress";
import { Flame } from "lucide-react-native";
import { Text, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { btnSurface, well3d } from "@/components/surface/recipes";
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
  const disc = btnSurface(isDark).resting;
  const { arc, title, detail, remaining, allowance } =
    communityCreationProgress(quota);
  return (
    <View
      accessible
      className="w-full gap-2 rounded-2xl border p-3"
      style={{
        backgroundColor: card.background,
        borderColor: card.border,
        boxShadow: card.shadows,
      }}
    >
      <View className="flex-row items-center gap-3">
        <View
          className="size-16 items-center justify-center rounded-full border"
          style={{
            backgroundColor: well.background,
            borderColor: well.border,
            boxShadow: well.shadows,
          }}
        >
          <Svg
            width={62}
            height={62}
            viewBox="0 0 64 64"
            fill="none"
            style={{ position: "absolute" }}
          >
            <Defs>
              <LinearGradient id="standing" x1="0%" x2="100%" y1="0%" y2="0%">
                <Stop stopColor="#ffba47" offset="0%" />
                <Stop stopColor="#f56a14" offset="100%" />
              </LinearGradient>
            </Defs>
            <Circle
              cx={32}
              cy={32}
              r={26}
              stroke={theme.inputText}
              strokeOpacity={0.1}
              strokeWidth={7}
            />
            {arc[0] > 0 && (
              <Circle
                cx={32}
                cy={32}
                r={26}
                stroke="url(#standing)"
                strokeWidth={7}
                strokeLinecap="round"
                strokeDasharray={arc}
                transform="rotate(-90 32 32)"
              />
            )}
          </Svg>
          <Gradient3D
            colors={disc.colors}
            shadows={disc.shadows}
            style={{ width: 38, height: 38 }}
          />
        </View>
        <View className="flex-1 gap-0.5">
          <Text
            className="font-sofiaProSoftMed text-sm"
            style={{ color: theme.inputText }}
          >
            {title}
          </Text>
          <Text
            className="font-sofiaProSoft text-[13px]"
            style={{ color: theme.dividerText }}
          >
            {detail}
          </Text>
          <View className="flex-row flex-wrap items-center gap-x-2">
            {remaining && (
              <Text
                className="font-sofiaProSoft text-xs"
                style={{ color: theme.inputText }}
              >
                {remaining} to go
              </Text>
            )}
            <View className="flex-row items-center gap-1">
              <Flame color="#f97316" fill="#f97316" size={14} />
              <Text
                className="font-sofiaProSoft text-xs"
                style={{ color: theme.dividerText }}
              >
                {quota.aura.toLocaleString("en-US")} aura
              </Text>
            </View>
          </View>
        </View>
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
