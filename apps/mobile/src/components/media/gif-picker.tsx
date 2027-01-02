import { Image } from "expo-image";
import { Search, X, RefreshCw } from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { themeText } from "@/components/surface/recipes";
import type { KlipyGif } from "@/features/composer/lib/pick-media";
import { apiJson } from "@/features/media-upload/lib/upload-api";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { useAppTheme } from "@/theme";

const PLACEHOLDER = "Search GIFs";

// `.reels-panel` and `.reels-input`, light + dark.
export function reelsPanel(isDark: boolean) {
  return isDark
    ? {
        background: "#171717",
        border: "rgba(255, 255, 255, 0.12)",
        shadows:
          "inset 0 0 0 1px rgba(255, 255, 255, 0.08), inset 0 1px 2px rgba(255, 255, 255, 0.06), inset 0 -2px 4px rgba(0, 0, 0, 0.1), 0 0 0 1px rgba(45, 50, 60, 0.95), 0 1px 1px rgba(255, 255, 255, 0.35), 0 3px 5px rgba(0, 0, 0, 0.2)",
      }
    : {
        background: "#f3f4f6",
        border: "rgba(0, 0, 0, 0.12)",
        shadows:
          "inset 0 0 0 1px rgba(255, 255, 255, 0.7), inset 0 1px 2px rgba(255, 255, 255, 0.8), inset 0 -1px 2px rgba(0, 0, 0, 0.03), 0 0 0 1px rgba(0, 0, 0, 0.1), 0 1px 3px rgba(0, 0, 0, 0.06), 0 6px 20px rgba(0, 0, 0, 0.12)",
      };
}

export function reelsInput(isDark: boolean) {
  return isDark
    ? {
        background: "#232323",
        border: "rgba(255, 255, 255, 0.1)",
        shadows:
          "inset 0 0 0 1px rgba(255, 255, 255, 0.08), inset 0 1px 2px rgba(255, 255, 255, 0.06), inset 0 -2px 4px rgba(0, 0, 0, 0.1), 0 0 0 1px rgba(45, 50, 60, 0.95), 0 1px 1px rgba(255, 255, 255, 0.35), 0 3px 5px rgba(0, 0, 0, 0.2)",
      }
    : {
        background: "#f9f9f9",
        border: "rgba(0, 0, 0, 0.12)",
        shadows:
          "inset 0 0 0 1px rgba(255, 255, 255, 0.7), inset 0 1px 2px rgba(255, 255, 255, 0.9), inset 0 -2px 4px rgba(0, 0, 0, 0.03), 0 0 0 1px rgba(0, 0, 0, 0.1), 0 1px 3px rgba(0, 0, 0, 0.06)",
      };
}

export function ExpressionSearch({
  value,
  onChange,
  placeholder,
  label = placeholder,
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  label?: string;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const input = reelsInput(isDark);
  return (
    <View
      style={[
        styles.search,
        {
          backgroundColor: input.background,
          borderColor: input.border,
          boxShadow: input.shadows,
        },
      ]}
    >
      <Search color={text.muted} size={16} />
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={100}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={text.muted}
        style={[styles.searchField, { color: text.foreground }]}
        value={value}
      />
      {value ? (
        <Pressable
          accessibilityLabel="Clear search"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onChange("")}
        >
          <X color={text.muted} size={16} />
        </Pressable>
      ) : null}
    </View>
  );
}

function GifTile({
  gif,
  width,
  priority,
  disabled,
  onSelect,
}: {
  gif: KlipyGif;
  width: number;
  priority: "normal" | "high";
  disabled: boolean;
  onSelect: (gif: KlipyGif) => void;
}) {
  const { isDark } = useAppTheme();
  const [attempt, setAttempt] = useState(0);
  const failed = attempt > 1;
  return (
    <Pressable
      accessibilityLabel={
        failed ? "Retry GIF preview" : `Select GIF: ${gif.title || "untitled"}`
      }
      accessibilityRole="button"
      disabled={disabled}
      onPress={() => (failed ? setAttempt(0) : onSelect(gif))}
      style={({ pressed }) => [
        styles.cell,
        {
          width,
          height: width,
          backgroundColor: isDark ? "#303030" : "#e3e4e6",
        },
        pressed && styles.cellPressed,
      ]}
    >
      {failed ? (
        <RefreshCw size={18} color={themeText(isDark).muted} />
      ) : (
        <Image
          key={attempt}
          priority={priority}
          contentFit="cover"
          source={{ uri: attempt === 0 ? gif.preview : gif.url }}
          onError={() => setAttempt(attempt + 1)}
          style={{ width, height: width }}
        />
      )}
    </Pressable>
  );
}

export function GifPicker({
  disabled = false,
  onClose,
  onSelect,
}: {
  disabled?: boolean;
  onClose?: () => void;
  onSelect: (gif: KlipyGif) => void;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const [query, setQuery] = useState("");
  const [width, setWidth] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    gifs?: KlipyGif[];
  } | null>(null);
  const trimmed = query.trim();
  const key = JSON.stringify([trimmed, revision]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        const path = trimmed
          ? `/api/gifs/search?q=${encodeURIComponent(trimmed)}`
          : "/api/gifs/trending";
        void apiJson<{ gifs: KlipyGif[] }>(path, { signal: controller.signal })
          .then((data) => {
            if (!controller.signal.aborted) {
              setResult({ key, gifs: data.gifs });
            }
            return data;
          })
          .catch(() => {
            if (!controller.signal.aborted) {
              setResult({ key });
            }
          });
      },
      trimmed ? 300 : 0
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, trimmed]);

  const columns = width >= 354 ? 4 : 3;
  const side = Math.floor((width - (columns - 1) * 6) / columns);
  const loaded = result?.key === key;
  return (
    <View style={styles.wrap}>
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <ExpressionSearch
            label="Search KLIPY"
            placeholder={PLACEHOLDER}
            value={query}
            onChange={setQuery}
          />
        </View>
        {onClose ? (
          <IconButton3D
            accessibilityLabel="Close GIF picker"
            icon={X}
            onPress={onClose}
            size={40}
            iconSize={18}
          />
        ) : null}
      </View>
      <View className="flex-row items-center justify-between px-1">
        <Text
          style={{
            color: text.foreground,
            fontSize: 12,
            fontFamily: "SofiaProMed",
          }}
        >
          {trimmed ? "Results" : "Trending"}
        </Text>
        <Text
          style={{ color: text.muted, fontFamily: "SofiaProReg", fontSize: 11 }}
        >
          Powered by KLIPY
        </Text>
      </View>
      <ScrollView
        key={key}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
        style={styles.gridScroll}
        contentContainerStyle={styles.grid}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {side > 0 &&
          !loaded &&
          Array.from({ length: columns * 2 }, (_, index) => (
            <View
              key={index}
              style={[
                styles.cell,
                {
                  width: side,
                  height: side,
                  backgroundColor: isDark ? "#303030" : "#e3e4e6",
                },
              ]}
            />
          ))}
        {loaded && !result.gifs && (
          <Pressable
            accessibilityRole="button"
            onPress={() => setRevision(revision + 1)}
            style={styles.empty}
          >
            <Text style={{ fontFamily: "SofiaProMed", color: text.muted }}>
              GIFs unavailable · Tap to retry
            </Text>
          </Pressable>
        )}
        {loaded && result.gifs?.length === 0 && (
          <Text style={[styles.empty, { color: text.muted }]}>
            {trimmed ? "No matching GIFs" : "No trending GIFs available"}
          </Text>
        )}
        {side > 0 &&
          loaded &&
          result.gifs?.map((gif, index) => (
            <GifTile
              key={gif.id}
              gif={gif}
              disabled={disabled}
              width={side}
              priority={index < columns * 2 ? "high" : "normal"}
              onSelect={onSelect}
            />
          ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  cell: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    overflow: "hidden",
  },
  cellPressed: {
    boxShadow:
      "inset 0 0 0 1px rgba(255, 255, 255, 0.35), inset 0 1px 2px rgba(255, 255, 255, 0.3), 0 0 0 1px rgba(170, 60, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.3)",
    transform: [{ scale: 1.03 }],
  },
  empty: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    alignItems: "center",
    paddingVertical: 28,
    textAlign: "center",
    width: "100%",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingBottom: 6,
  },
  gridScroll: {
    flex: 1,
  },
  search: {
    alignItems: "center",
    borderRadius: 14,
    margin: 2,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchField: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    minWidth: 0,
    padding: 0,
  },
  wrap: {
    flex: 1,
    gap: 6,
    minHeight: 0,
    width: "100%",
  },
});
