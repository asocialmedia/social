import { lemmyPageNumbers } from "@asm/protocols/contracts";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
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
  const step = (previous: boolean) => {
    const disabled = previous ? page === 1 : page === lastKnown;
    const Icon = previous ? ChevronLeft : ChevronRight;
    return (
      <Pressable
        accessibilityLabel={previous ? "Previous page" : "Next page"}
        accessibilityRole="button"
        disabled={disabled}
        hitSlop={4}
        className="active:opacity-70"
        style={{ opacity: disabled ? 0.5 : 1 }}
        onPress={() => onPage(page + (previous ? -1 : 1))}
      >
        <Gradient3D
          radius={12}
          colors={neutral.colors}
          shadows={neutral.shadows}
          style={{ width: 36, height: 36 }}
        >
          <Icon size={16} color={neutral.text} />
        </Gradient3D>
      </Pressable>
    );
  };
  return (
    <View className="flex-row flex-wrap items-center justify-center gap-[4px] p-[16px]">
      {step(true)}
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
            <View className="size-[36px] items-center justify-center">
              {selected ? (
                <Gradient3D
                  radius={12}
                  colors={ORANGE_GRADIENT}
                  shadows={orangeSurfaceShadows(isDark)}
                  style={{ position: "absolute", width: 36, height: 36 }}
                />
              ) : null}
              <Text
                className="font-sofiaProSoftMed text-[14px] tabular-nums"
                style={{ color: selected ? "#ffffff" : neutral.text }}
              >
                {value}
              </Text>
            </View>
          </Pressable>
        );
      })}
      {step(false)}
    </View>
  );
}
