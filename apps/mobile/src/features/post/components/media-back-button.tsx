import { ChevronLeft } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  RAIL_ICON_COLOR,
  RailButton,
} from "@/features/gusts/components/rail-button";

export function MediaBackButton({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <RailButton
      accessibilityLabel="Close viewer"
      onPress={onClose}
      size={40}
      style={{
        position: "absolute",
        left: 12,
        top: insets.top + 12,
        zIndex: 30,
      }}
    >
      <ChevronLeft color={RAIL_ICON_COLOR} size={20} />
    </RailButton>
  );
}
