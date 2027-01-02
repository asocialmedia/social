import { X } from "lucide-react-native";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SidebarSkeleton } from "@/components/feedback/sidebar-skeleton";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { useAppTheme } from "@/theme";

export function CommunitySidebarPlaceholder({
  onClose,
  side = "left",
}: {
  onClose: () => void;
  side?: "left" | "right";
}) {
  const { theme } = useAppTheme();
  const block = { backgroundColor: theme.dividerLine };
  return (
    <SafeAreaView
      edges={["top", "bottom", side]}
      style={{ flex: 1, backgroundColor: theme.containerBg }}
    >
      <View className="gap-3 overflow-hidden px-4 py-3">
        <View className="flex-row items-center gap-3">
          <View className="size-9 rounded-xl" style={block} />
          <View className="flex-1 gap-1.5">
            <View className="h-3 w-3/4 rounded" style={block} />
            <View className="h-2.5 w-2/5 rounded" style={block} />
          </View>
          <IconButton3D
            accessibilityLabel="Close sidebar"
            onPress={onClose}
            icon={X}
            size={36}
          />
        </View>
        {side === "left" ? (
          <View className="h-11 rounded-xl" style={block} />
        ) : null}
        <SidebarSkeleton section={side === "left" ? "channels" : "topics"} />
        <View className="mx-2 h-px" style={block} />
        <SidebarSkeleton section={side === "left" ? "members" : "recents"} />
      </View>
    </SafeAreaView>
  );
}
