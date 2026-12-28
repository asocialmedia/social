import { lemmyPageNumbers } from "@asm/protocols/contracts";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import {
  btnGray,
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
} from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

export function LemmyPagination({
  page,
  lastKnown,
  onPage,
}: {
  page: number;
  lastKnown: number;
  onPage: (page: number) => void;
}) {
  const { isDark } = useAppTheme();
  const neutral = btnGray(isDark).resting;
  return (
    <View className="flex-row flex-wrap items-center justify-center gap-1.5 px-2 py-5">
      <IconButton3D
        icon={ChevronLeft}
        accessibilityLabel="Previous page"
        disabled={page === 1}
        onPress={() => onPage(page - 1)}
        size={36}
      />
      {lemmyPageNumbers(page, lastKnown).map((value) => {
        const selected = page === value;
        return (
          <Pressable
            key={value}
            accessibilityLabel={`Page ${value}`}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled: selected }}
            disabled={selected}
            onPress={() => onPage(value)}
            hitSlop={3}
            style={({ pressed }) => ({
              transform: [{ translateY: pressed ? 1 : 0 }],
            })}
          >
            <Gradient3D
              colors={selected ? ORANGE_GRADIENT : neutral.colors}
              shadows={
                selected ? orangeSurfaceShadows(isDark) : neutral.shadows
              }
              style={{ minHeight: 36, minWidth: 36, paddingHorizontal: 6 }}
            >
              <Text
                className="font-sofiaProSoftBold text-sm"
                style={{ color: selected ? "#ffffff" : neutral.text }}
              >
                {value}
              </Text>
            </Gradient3D>
          </Pressable>
        );
      })}
      <IconButton3D
        icon={ChevronRight}
        accessibilityLabel="Next page"
        disabled={page === lastKnown}
        onPress={() => onPage(page + 1)}
        size={36}
      />
    </View>
  );
}
