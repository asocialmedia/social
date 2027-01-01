// Native port of web's `components/settings/settings-search.tsx`: a query
// field with a dropdown of matching settings entries, each tagged with the tab
// it lives in. Selecting one switches to that tab and scrolls to the section.
import { searchSettings, TAB_LABELS } from "@asm/ui/lib/settings-search";
import { Search, X } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { premiumInput, themeText } from "@/components/surface/recipes";
import { SURFACE_SHADOWS, SURFACE_SHADOWS_DARK, useAppTheme } from "@/theme";

import type { SettingsTab } from "../lib/settings-tabs";

interface SettingsSearchProps {
  activeTab?: SettingsTab;
  onNavigate: (tab: SettingsTab, sectionId?: string) => void;
}

export function SettingsSearch({ activeTab, onNavigate }: SettingsSearchProps) {
  const { isDark, theme } = useAppTheme();
  const text = themeText(isDark);
  const [focused, setFocused] = useState(false);
  const field = premiumInput(isDark, focused);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const previousTabRef = useRef(activeTab);

  useEffect(() => {
    if (previousTabRef.current !== activeTab) {
      previousTabRef.current = activeTab;
      setOpen(false);
    }
  }, [activeTab]);

  const results = useMemo(() => searchSettings(query), [query]);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  const showPanel = open && results.length > 0;
  const showEmpty = open && Boolean(query.trim()) && results.length === 0;

  return (
    <View style={styles.root}>
      {/* Android does not paint an inset box-shadow on a TextInput, so the
          premium-input recipe rides a wrapper View, matching every other
          field in the app. */}
      <View
        style={[
          styles.inputWrap,
          {
            backgroundColor: field.background,
            boxShadow: field.shadows,
          },
        ]}
      >
        <Search color={theme.dividerText} size={16} />
        <TextInput
          accessibilityLabel="Search settings"
          autoCapitalize="none"
          autoCorrect={false}
          onBlur={() => setFocused(false)}
          onChangeText={(value) => {
            setQuery(value);
            setOpen(true);
          }}
          onFocus={() => {
            setFocused(true);
            setOpen(true);
          }}
          onSubmitEditing={() => Keyboard.dismiss()}
          placeholder="Search settings"
          placeholderTextColor={field.placeholder}
          returnKeyType="search"
          style={[styles.input, { color: field.text }]}
          value={query}
        />
        {query ? (
          <Pressable
            accessibilityLabel="Clear search"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setQuery("")}
            style={styles.clear}
          >
            <X color={theme.dividerText} size={14} />
          </Pressable>
        ) : null}
      </View>

      {showPanel ? (
        <ScrollView
          contentContainerStyle={styles.panelContent}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          style={[
            styles.panel,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
            },
          ]}
        >
          {results.map((result) => (
            <Pressable
              accessibilityRole="button"
              key={result.id}
              onPress={() => {
                Keyboard.dismiss();
                close();
                onNavigate(result.tab, result.sectionId);
              }}
              style={({ pressed }) => [
                styles.resultRow,
                pressed ? { backgroundColor: theme.containerBg } : null,
              ]}
            >
              <View style={styles.minWidthZero}>
                <Text style={[styles.resultLabel, { color: text.foreground }]}>
                  {result.label}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.resultDesc, { color: text.muted }]}
                >
                  {result.description}
                </Text>
              </View>
              <View
                style={[
                  styles.tabTag,
                  {
                    backgroundColor: isDark
                      ? "rgba(255,255,255,0.06)"
                      : "rgba(0,0,0,0.05)",
                    borderColor: theme.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.tabTagText, { color: text.muted }]}>
                  {TAB_LABELS[result.tab]}
                </Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {showEmpty ? (
        <View
          accessibilityLiveRegion="polite"
          style={[
            styles.panel,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
            },
          ]}
        >
          <View style={styles.empty}>
            <Text style={[styles.resultLabel, { color: text.foreground }]}>
              No settings found
            </Text>
            <Text style={[styles.resultDesc, { color: text.muted }]}>
              Nothing matches &quot;{query}&quot;, try something else
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  clear: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  empty: { alignItems: "center", gap: 4, padding: 16 },
  input: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    minWidth: 0,
    padding: 0,
  },
  inputWrap: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    flexDirection: "row",
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 12,
    position: "relative",
  },
  minWidthZero: { flexShrink: 1, minWidth: 0 },
  panel: {
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    elevation: 12,
    left: 0,
    maxHeight: 280,
    padding: 6,
    position: "absolute",
    right: 0,
    top: "100%",
    zIndex: 50,
  },
  panelContent: { gap: 2 },
  resultDesc: { fontFamily: "SofiaProReg", fontSize: 12 },
  resultLabel: { fontFamily: "SofiaProMed", fontSize: 14 },
  resultRow: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 10,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  root: { flex: 1, minWidth: 0, position: "relative", zIndex: 50 },
  tabTag: {
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  tabTagText: {
    fontFamily: "SofiaProBold",
    fontSize: 12,
    fontWeight: "normal",
  },
});
