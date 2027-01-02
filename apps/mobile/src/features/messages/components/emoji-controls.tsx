import { REACTION_CATEGORIES } from "@asm/messages";
import type { ReactionCatalog } from "@asm/messages";
import { Image } from "expo-image";
import { useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { ExpressionSearch, reelsInput } from "@/components/media/gif-picker";
import { chip3d } from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

export function EmojiGlyph({
  catalog,
  emoji,
}: {
  catalog: ReactionCatalog | null;
  emoji: string;
}) {
  const source = catalog?.artwork?.(emoji);
  const [failed, setFailed] = useState<number>();
  return typeof source === "number" && failed !== source ? (
    <Image
      source={source}
      cachePolicy="memory-disk"
      recyclingKey={emoji}
      onError={() => setFailed(source)}
      style={{ height: 26, width: 26 }}
    />
  ) : (
    <Text style={{ fontSize: 25 }}>{emoji}</Text>
  );
}

export function EmojiControls({
  query,
  onQuery,
  group,
  onGroup,
  children,
}: {
  query: string;
  onQuery: (value: string) => void;
  group: number;
  onGroup: (group: number) => void;
  children?: ReactNode;
}) {
  return (
    <>
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <ExpressionSearch
            placeholder="Search emojis"
            value={query}
            onChange={onQuery}
          />
        </View>
        {children}
      </View>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          gap: 7,
          paddingHorizontal: 3,
          paddingVertical: 6,
        }}
        style={{ flexGrow: 0, flexShrink: 0 }}
      >
        {REACTION_CATEGORIES.map((category) => (
          <ExpressionChip
            key={category.id}
            label={category.label}
            selected={!query && group === category.id}
            onPress={() => {
              onGroup(category.id);
              onQuery("");
            }}
          />
        ))}
      </ScrollView>
    </>
  );
}

export function ExpressionChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const { isDark, theme } = useAppTheme();
  const resting = chip3d(isDark);
  const active = reelsInput(isDark);
  const recipe = selected ? active : resting;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 34,
        justifyContent: "center",
        paddingHorizontal: 12,
        borderRadius: 12,
        backgroundColor: recipe.background,
        borderColor: recipe.border,
        borderWidth: 1,
        boxShadow: recipe.shadows,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text
        style={{
          color: selected ? theme.inputText : theme.dividerText,
          fontFamily: selected ? "SofiaProBold" : "SofiaProMed",
          fontSize: 12,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
