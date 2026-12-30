// The transcript sheet is shared by Gusts and the post media viewer.
import { Image } from "expo-image";
import {
  Check,
  Clipboard as ClipboardIcon,
  Search,
  X,
} from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Dimensions,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import zephImage from "@/assets/images/zeph.png";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  btnSurface,
  metaChip,
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
  panel3d,
  premiumInput,
  themeText,
} from "@/components/surface/recipes";
import type { TranscriptCue } from "@/features/feed/lib/transcript-cues";
import {
  keyboardOverlap,
  keyboardScreenTop,
} from "@/lib/layout/keyboard-overlap";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { useAppTheme } from "@/theme";

import {
  filterCues,
  formatCueTime,
  isCueActive,
  transcriptCopyText,
} from "../lib/transcript-view";

// expo-clipboard is a native module: an install that predates the dev
// build would throw at import, so it loads lazily and falls back to the
// system share sheet.
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    const Clipboard = await import("expo-clipboard");
    await Clipboard.setStringAsync(text);
    return true;
  } catch (error) {
    logWarn("gusts.clipboard_unavailable", {
      reason: error instanceof Error ? error.message : String(error),
    });
    try {
      await Share.share({ message: text });
    } catch {
      // Dismissing the share sheet is not an error.
    }
    return false;
  }
}

function TranscriptAction({
  copied,
  onPress,
}: {
  copied?: boolean;
  onPress: () => void;
}) {
  const { isDark } = useAppTheme();
  const button = btnSurface(isDark);
  const close = copied === undefined;
  return (
    <Pressable
      accessibilityLabel={close ? "Close transcript" : "Copy transcript"}
      accessibilityRole="button"
      hitSlop={5}
      onPress={onPress}
    >
      {({ pressed }) => {
        const surface = pressed ? button.pressed : button.resting;
        const confirmation = isDark ? "#6ee7b7" : "#047857";
        const color = copied && !pressed ? confirmation : surface.text;
        const Icon = copied ? Check : ClipboardIcon;
        return (
          <Gradient3D
            colors={surface.colors}
            shadows={surface.shadows}
            style={[
              styles.action,
              close ? styles.closeBtn : styles.copyBtn,
              pressed && styles.pressed,
            ]}
          >
            {close ? (
              <X size={18} color={color} />
            ) : (
              <>
                <Icon color={color} size={16} />
                <Text style={[styles.copyText, { color }]}>
                  {copied ? "Copied" : "Copy"}
                </Text>
              </>
            )}
          </Gradient3D>
        );
      }}
    </Pressable>
  );
}

export function TranscriptDrawer({
  cues,
  currentTime,
  duration,
  loading,
  onClose,
  onSeek,
  rawTranscript,
}: {
  cues: readonly TranscriptCue[];
  currentTime: number;
  duration: number;
  loading: boolean;
  onClose: () => void;
  onSeek: (seconds: number) => void;
  rawTranscript: string | null | undefined;
}) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { isDark } = useAppTheme();
  const panel = panel3d(isDark);
  const { foreground, muted } = themeText(isDark);
  const stamp = metaChip(isDark);
  const [focused, setFocused] = useState(false);
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [sheetHeight, setSheetHeight] = useState(0);
  const field = premiumInput(isDark, focused);
  const hasText = cues.length > 0 || Boolean(rawTranscript?.trim());
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [slide] = useState(() => new Animated.Value(0));
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    Animated.spring(slide, {
      damping: 28,
      mass: 1,
      stiffness: 280,
      toValue: 1,
      useNativeDriver: true,
    }).start();
    return () => {
      if (copiedTimer.current) {
        clearTimeout(copiedTimer.current);
      }
    };
  }, [slide]);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      (event) => {
        Keyboard.scheduleLayoutAnimation(event);
        setKeyboardTop(
          keyboardScreenTop({
            bottomInset: insets.bottom,
            height: event.endCoordinates.height,
            platform: Platform.OS,
            screenHeight: Dimensions.get("screen").height,
            screenY: event.endCoordinates.screenY,
          })
        );
      }
    );
    const hide = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      (event) => {
        Keyboard.scheduleLayoutAnimation(event);
        setKeyboardTop(null);
      }
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [insets.bottom]);

  const close = () => {
    Keyboard.dismiss();
    Animated.spring(slide, {
      damping: 28,
      mass: 1,
      stiffness: 280,
      toValue: 0,
      useNativeDriver: true,
    }).start(() => onClose());
  };

  const visible = useMemo(() => filterCues(cues, query), [cues, query]);
  const bottom = keyboardOverlap(window.height, keyboardTop);
  const maxHeight = Math.max(
    0,
    Math.min(window.height * 0.75, window.height - bottom - insets.top - 8)
  );
  const seekable = (cue: TranscriptCue) =>
    Number.isFinite(cue.start) &&
    cue.start >= 0 &&
    (!(duration > 0) || cue.start < duration);

  const copy = () => {
    const text = transcriptCopyText(cues, rawTranscript);
    if (!text) {
      return;
    }
    void (async () => {
      const done = await copyToClipboard(text);
      if (!done) {
        return;
      }
      setCopied(true);
      toast({ title: "Transcript copied to clipboard" });
      if (copiedTimer.current) {
        clearTimeout(copiedTimer.current);
      }
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    })();
  };

  let body;
  if (loading) {
    body = (
      <View style={styles.center}>
        <Spinner3D size={28} />
      </View>
    );
  } else if (cues.length === 0 && rawTranscript?.trim()) {
    body = (
      <ScrollView
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rawWrap}
        showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
      >
        <Text style={[styles.rawText, { color: foreground }]}>
          {rawTranscript.trim()}
        </Text>
      </ScrollView>
    );
  } else if (cues.length === 0) {
    body = (
      <View style={styles.center}>
        <Image
          accessibilityLabel=""
          contentFit="contain"
          source={zephImage}
          style={styles.emptyArt}
        />
        <Text style={[styles.emptyText, { color: muted }]}>
          No transcript available for this video
        </Text>
      </View>
    );
  } else {
    body = (
      <ScrollView
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
      >
        {visible.length === 0 ? (
          <Text style={[styles.emptyText, { color: muted }]}>
            No matching lines
          </Text>
        ) : null}
        {visible.map((cue) => {
          // Some caption tracks continue past the clip. Preserve their text for
          // search and copy without advertising a seek outside the player.
          if (!seekable(cue)) {
            return (
              <View key={`${cue.start}-${cue.text}`} style={styles.row}>
                <View style={styles.stamp}>
                  <Text style={[styles.stampText, { color: muted }]}>—</Text>
                </View>
                <Text style={[styles.cueText, { color: foreground }]}>
                  {cue.text}
                </Text>
              </View>
            );
          }
          const live = isCueActive(cue, currentTime);
          return (
            <Pressable
              accessibilityLabel={`Seek to ${formatCueTime(cue.start)}`}
              accessibilityRole="button"
              key={`${cue.start}-${cue.text}`}
              onPress={() => onSeek(cue.start)}
              style={[styles.row, live && styles.rowLive]}
            >
              {live ? (
                <Gradient3D
                  colors={ORANGE_GRADIENT}
                  radius={7}
                  shadows={orangeSurfaceShadows(isDark)}
                  style={styles.stamp}
                >
                  <Text style={styles.stampText}>
                    {formatCueTime(cue.start)}
                  </Text>
                </Gradient3D>
              ) : (
                <View
                  style={[
                    styles.stamp,
                    {
                      backgroundColor: stamp.background,
                      borderColor: stamp.border,
                      borderWidth: 1,
                      boxShadow: stamp.shadows,
                    },
                  ]}
                >
                  <Text style={[styles.stampText, { color: stamp.color }]}>
                    {formatCueTime(cue.start)}
                  </Text>
                </View>
              )}
              <Text
                style={[
                  styles.cueText,
                  { color: foreground },
                  live && styles.cueTextLive,
                ]}
              >
                {cue.text}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    );
  }

  return (
    <Animated.View
      accessibilityViewIsModal
      onLayout={(event) => {
        if (!query && keyboardTop === null) {
          setSheetHeight(event.nativeEvent.layout.height);
        }
      }}
      style={[
        styles.sheet,
        {
          maxHeight,
          bottom,
          minHeight: Math.min(
            maxHeight,
            query || keyboardTop !== null ? Math.max(320, sheetHeight) : 320
          ),
          paddingBottom: keyboardTop === null ? insets.bottom : 0,
          backgroundColor: panel.background,
          borderColor: panel.border,
          boxShadow: panel.shadows,
          transform: [
            {
              translateY: slide.interpolate({
                inputRange: [0, 1],
                outputRange: [maxHeight, 0],
              }),
            },
          ],
        },
      ]}
    >
      <View
        style={[
          styles.handle,
          {
            backgroundColor: stamp.background,
            borderColor: stamp.border,
            boxShadow: stamp.shadows,
          },
        ]}
      />
      <View style={styles.header}>
        <Image
          accessibilityLabel=""
          contentFit="contain"
          source={zephImage}
          style={styles.zeph}
        />
        <View style={styles.headerCopy}>
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: foreground }]}
          >
            Transcript
          </Text>
          {cues.some(seekable) ? (
            <Text style={[styles.subtitle, { color: muted }]}>
              Tap a time to jump to it
            </Text>
          ) : null}
        </View>
        {hasText ? <TranscriptAction copied={copied} onPress={copy} /> : null}
        <TranscriptAction onPress={close} />
      </View>
      {cues.length > 0 ? (
        <View
          style={[
            styles.search,
            { backgroundColor: field.background, boxShadow: field.shadows },
          ]}
        >
          <Search color={focused ? "#f97316" : muted} size={17} />
          <TextInput
            accessibilityLabel="Search in transcript"
            autoCorrect={false}
            onBlur={() => setFocused(false)}
            onChangeText={setQuery}
            onFocus={() => setFocused(true)}
            placeholder="Search in transcript"
            placeholderTextColor={field.placeholder}
            returnKeyType="search"
            selectionColor="#f97316"
            style={[styles.searchInput, { color: field.text }]}
            value={query}
          />
          {query ? (
            <Pressable
              accessibilityLabel="Clear search"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setQuery("")}
            >
              <X color={muted} size={16} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {body}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: {
    alignItems: "center",
    gap: 12,
    justifyContent: "center",
    paddingVertical: 40,
  },
  action: {
    flexDirection: "row",
    gap: 6,
    height: 36,
  },
  closeBtn: { width: 36 },
  copyBtn: { minWidth: 84, paddingHorizontal: 12 },
  pressed: { transform: [{ translateY: 1 }] },
  copyText: {
    fontFamily: "SofiaProMed",
    fontSize: 13,
    fontWeight: "normal",
  },
  cueText: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 20,
  },
  cueTextLive: {
    fontFamily: "SofiaProMed",
  },
  emptyArt: {
    height: 64,
    opacity: 0.5,
    width: 64,
  },
  emptyText: {
    textAlign: "center",
    paddingVertical: 12,
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
  },
  handle: {
    alignSelf: "center",
    borderWidth: 1,
    borderRadius: 9999,
    height: 6,
    marginBottom: 8,
    marginTop: 10,
    width: 40,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    paddingBottom: 12,
    paddingHorizontal: 16,
  },
  headerCopy: {
    flex: 1,
  },
  list: {
    gap: 4,
    paddingBottom: 24,
    paddingHorizontal: 12,
  },
  rawText: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 22,
  },
  rawWrap: {
    paddingBottom: 24,
    paddingHorizontal: 16,
  },
  row: {
    alignItems: "flex-start",
    borderColor: "transparent",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    padding: 10,
  },
  rowLive: {
    backgroundColor: "rgba(249, 115, 22, 0.15)",
    borderColor: "#f97316",
  },
  search: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 8,
    marginBottom: 8,
    marginHorizontal: 16,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
    height: 40,
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    left: 0,
    overflow: "hidden",
    position: "absolute",
    right: 0,
    zIndex: 70,
  },
  stamp: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
    minWidth: 44,
    height: 22,
    paddingHorizontal: 6,
  },
  stampText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontVariant: ["tabular-nums"],
    fontSize: 12,
  },
  subtitle: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
  },
  title: {
    fontFamily: "SofiaProBold",
    fontSize: 16,
    fontWeight: "normal",
  },
  zeph: {
    height: 34,
    width: 34,
  },
});
