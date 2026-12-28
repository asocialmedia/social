import type { GestureResponderEvent } from "react-native";
import { Text } from "react-native";

import { useAppTheme } from "@/theme";

// Federated handles need room for both the username and the instance. Keep
// the source mark and timestamp beside the name, and let this line wrap.
export function ExternalAddress({
  handle,
  onPress,
  onLongPress,
}: {
  handle: string;
  onPress?: (event: GestureResponderEvent) => void;
  onLongPress?: () => void;
}) {
  const { theme } = useAppTheme();
  return (
    <Text
      accessibilityRole={onPress ? "link" : "text"}
      accessibilityLabel={onPress ? `Open @${handle}'s profile` : `@${handle}`}
      onPress={onPress}
      onLongPress={onLongPress}
      style={{
        fontFamily: "SofiaProReg",
        fontSize: 13,
        lineHeight: 18,
        color: theme.dividerText,
        flexShrink: 1,
      }}
    >
      @{handle}
    </Text>
  );
}
