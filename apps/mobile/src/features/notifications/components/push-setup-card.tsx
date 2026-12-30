import { BellRing, Settings2 } from "lucide-react-native";
import { Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { AuthPrimaryButton } from "@/features/auth/components/auth-primary-button";
import {
  NAV_ACTIVE_DARK,
  NAV_ACTIVE_LIGHT,
} from "@/features/home/components/mobile-bottom-nav";
import { SURFACE_SHADOWS, SURFACE_SHADOWS_DARK, useAppTheme } from "@/theme";

import { pushSetupCopy } from "../lib/push-setup";
import type { PushSetupStatus } from "../lib/push-setup";

export function PushSetupCard({
  status,
  onPress,
}: {
  status: PushSetupStatus;
  onPress: () => void;
}) {
  const { isDark, theme } = useAppTheme();
  const accent = isDark ? NAV_ACTIVE_DARK : NAV_ACTIVE_LIGHT;
  const { action, title, body } = pushSetupCopy(status);
  if (!title) {
    return null;
  }
  return (
    <View
      className="mx-4 mt-2 mb-4 gap-3.5 rounded-3xl border p-4"
      style={{
        backgroundColor: theme.backgroundAlt,
        borderColor: theme.cardBorder,
        boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
      }}
    >
      <View className="flex-row items-start gap-3">
        <Gradient3D
          radius={14}
          colors={accent.tint}
          shadows={accent.shadows}
          style={{ width: 42, height: 42 }}
        >
          <BellRing accessible={false} color={accent.color} size={22} />
        </Gradient3D>
        <View className="flex-1 gap-1">
          <Text
            accessibilityRole="header"
            className="text-base leading-5"
            style={{ fontFamily: "SofiaProBold", color: theme.inputText }}
          >
            {title}
          </Text>
          <Text
            className="text-sm leading-5"
            style={{ fontFamily: "SofiaProReg", color: theme.dividerText }}
          >
            {body}
          </Text>
        </View>
      </View>
      {action && status.reason !== "expo-go" ? (
        <AuthPrimaryButton
          icon={status.reason === "permission-denied" ? Settings2 : undefined}
          label={action}
          onPress={onPress}
        />
      ) : null}
    </View>
  );
}
