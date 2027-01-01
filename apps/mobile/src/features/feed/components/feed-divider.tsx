import { View } from "react-native";

export function FeedDivider({
  color,
  continuesThread = false,
}: {
  color: string;
  continuesThread?: boolean;
}) {
  return continuesThread ? null : (
    <View
      pointerEvents="none"
      style={{ height: 1, alignSelf: "stretch", backgroundColor: color }}
    />
  );
}
