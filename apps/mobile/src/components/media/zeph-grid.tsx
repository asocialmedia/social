import { ZEPH_STICKERS } from "@asm/media";
import type { ZephSticker } from "@asm/media";
import { Image } from "expo-image";
import { Pressable, ScrollView, View } from "react-native";

import { getApiBaseUrl } from "@/lib/network/api-env";

export function ZephGrid({
  disabled,
  onSelect,
}: {
  disabled: boolean;
  onSelect: (sticker: ZephSticker) => void;
}) {
  return (
    <ScrollView
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      style={{ flex: 1 }}
    >
      <View className="flex-row flex-wrap">
        {ZEPH_STICKERS.map((sticker) => (
          <Pressable
            key={sticker.id}
            accessibilityLabel={sticker.name}
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => onSelect(sticker)}
            className="aspect-square w-1/4 p-1"
            style={({ pressed }) => ({
              opacity: disabled ? 0.5 : 1,
              transform: [{ scale: pressed ? 0.94 : 1 }],
            })}
          >
            <Image
              contentFit="contain"
              source={{ uri: getApiBaseUrl() + sticker.path }}
              style={{ width: "100%", height: "100%" }}
            />
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}
