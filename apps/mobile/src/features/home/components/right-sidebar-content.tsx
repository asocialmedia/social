import { Search, X } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { premiumInput } from "@/components/surface/recipes";
import { SidebarContent } from "@/components/surface/sidebar-motion";
import { useSearchStore } from "@/features/search/state/search-store";
import { useAppTheme } from "@/theme";

export function RightSidebarContent({
  children,
  header,
  onClose,
}: {
  children: ReactNode;
  header?: ReactNode;
  onClose: () => void;
}) {
  const { isDark } = useAppTheme();
  const search = premiumInput(isDark, false);
  return (
    <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom", "right"]}>
      <View className="flex-row items-center justify-between gap-2 py-3 pr-4 pl-5">
        {header ?? (
          <Pressable
            accessibilityLabel="Search on asocialmedia"
            accessibilityRole="button"
            className="h-10 flex-1 flex-row items-center gap-2 rounded-xl px-3"
            style={({ pressed }) => ({
              backgroundColor: search.background,
              boxShadow: premiumInput(isDark, pressed).shadows,
            })}
            onPress={() => {
              onClose();
              useSearchStore.getState().open();
            }}
          >
            <Search color={search.placeholder} size={16} />
            <Text
              className="font-sofiaProSoft text-sm"
              style={{ color: search.placeholder }}
            >
              Search
            </Text>
          </Pressable>
        )}
        <IconButton3D
          icon={X}
          size={38}
          iconSize={19}
          accessibilityLabel="Close sidebar"
          onPress={onClose}
        />
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View className={header ? "gap-3 px-4 pb-4" : "gap-3 p-4"}>
          <SidebarContent>{children}</SidebarContent>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
