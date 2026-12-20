import { MessageCircle, RefreshCw, WifiOff } from "lucide-react-native";
import { Text, View } from "react-native";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { panel3d } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

export function PostReadNotice({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry?: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const panel = panel3d(isDark);
  const Icon = onRetry ? MessageCircle : WifiOff;
  return (
    <View
      className="mx-4 my-4 flex-row items-center gap-3 rounded-2xl p-4"
      style={{
        backgroundColor: panel.background,
        borderWidth: 1,
        borderColor: panel.border,
        boxShadow: panel.shadows,
      }}
    >
      <Icon size={21} color={theme.inputText} />
      <View className="flex-1 gap-1" accessible>
        <Text
          style={{
            fontFamily: "SofiaProBold",
            fontSize: 15,
            color: theme.inputText,
          }}
        >
          {title}
        </Text>
        <Text
          style={{
            fontFamily: "SofiaProReg",
            fontSize: 14,
            lineHeight: 19,
            color: theme.dividerText,
          }}
        >
          {description}
        </Text>
      </View>
      {onRetry ? (
        <IconButton3D
          icon={RefreshCw}
          size={38}
          iconSize={18}
          accessibilityLabel={`Retry loading ${title.toLowerCase()}`}
          onPress={onRetry}
        />
      ) : null}
    </View>
  );
}
