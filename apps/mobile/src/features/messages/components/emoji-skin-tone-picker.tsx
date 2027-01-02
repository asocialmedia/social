import { REACTION_SKIN_TONES } from "@asm/messages";
import { Check, ChevronDown } from "lucide-react-native";
import { useRef, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type { ViewInstance } from "react-native";

import { reelsInput } from "@/components/media/gif-picker";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import {
  btnSurface,
  orangeSurfaceShadows,
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
} from "@/components/surface/recipes";
import { panel3d } from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

export const TONE_PREVIEWS = ["👋", "👋🏻", "👋🏼", "👋🏽", "👋🏾", "👋🏿"] as const;

const PRIMARY = "#f66b15";

export function EmojiSkinTonePicker({
  disabled = false,
  onChange,
  tone,
}: {
  disabled?: boolean;
  onChange: (tone: number) => void;
  tone: number;
}) {
  const { isDark, theme } = useAppTheme();
  const { width, height: screenHeight } = useWindowDimensions();
  const button = btnSurface(isDark);
  const field = reelsInput(isDark);
  const panel = panel3d(isDark);
  const triggerRef = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(
    null
  );
  const panelWidth = Math.min(320, width - 16);
  const open = () => {
    triggerRef.current?.measureInWindow((x, y, triggerWidth, height) => {
      // align="end" sideOffset={8}.
      setAnchor({
        right: Math.max(
          8,
          Math.min(width - panelWidth - 8, width - (x + triggerWidth))
        ),
        top:
          y + height + 116 <= screenHeight
            ? y + height + 8
            : Math.max(8, y - 112),
      });
    });
  };
  const label = REACTION_SKIN_TONES[tone] ?? "Default";
  const foreground = isDark ? "#eeeeee" : "#202020";
  return (
    <>
      <Pressable
        accessibilityLabel={`Emoji skin tone: ${label}`}
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded: anchor !== null }}
        disabled={disabled}
        onPress={open}
        ref={triggerRef}
        hitSlop={4}
        style={[
          styles.triggerFrame,
          { borderColor: anchor ? PRIMARY : field.border },
          disabled && { opacity: 0.4 },
        ]}
      >
        {({ pressed }) => {
          const surface = pressed || anchor ? button.pressed : button.resting;
          return (
            <Gradient3D
              colors={surface.colors}
              shadows={surface.shadows}
              radius={13}
              style={styles.trigger}
            >
              <Text style={styles.triggerEmoji}>{TONE_PREVIEWS[tone]}</Text>
              <View
                style={
                  anchor ? { transform: [{ rotate: "180deg" }] } : undefined
                }
              >
                <ChevronDown color={surface.text} size={12} />
              </View>
            </Gradient3D>
          );
        }}
      </Pressable>
      <MotionModal
        animationType="fade"
        onRequestClose={() => setAnchor(null)}
        statusBarTranslucent
        transparent
        visible={anchor !== null}
      >
        <Pressable
          accessibilityLabel="Close skin tones"
          onPress={() => setAnchor(null)}
          style={StyleSheet.absoluteFill}
        />
        {anchor ? (
          <View
            accessibilityLabel="Emoji skin tone"
            style={[
              styles.panel,
              {
                backgroundColor: panel.background,
                borderColor: panel.border,
                boxShadow: panel.shadows,
                right: anchor.right,
                top: anchor.top,
                width: panelWidth,
              },
            ]}
          >
            <View style={styles.heading}>
              <Text style={[styles.headingText, { color: foreground }]}>
                Skin tone
              </Text>
              <Text style={[styles.headingLabel, { color: theme.dividerText }]}>
                {label}
              </Text>
            </View>
            <View accessibilityLabel="Skin tone choices" style={styles.grid}>
              {REACTION_SKIN_TONES.map((toneLabel, index) => {
                const selected = tone === index;
                return (
                  <Pressable
                    accessibilityLabel={`${toneLabel} skin tone`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={toneLabel}
                    onPress={() => {
                      onChange(index);
                      setAnchor(null);
                    }}
                    style={styles.choice}
                  >
                    {({ pressed }) => {
                      const surface = pressed ? button.pressed : button.resting;
                      const orange = pressed
                        ? ORANGE_PRESSED_GRADIENT
                        : ORANGE_GRADIENT;
                      return (
                        <Gradient3D
                          colors={selected ? orange : surface.colors}
                          shadows={
                            selected
                              ? orangeSurfaceShadows(isDark)
                              : surface.shadows
                          }
                          radius={12}
                          style={styles.choiceSurface}
                        >
                          <Text style={styles.choiceEmoji}>
                            {TONE_PREVIEWS[index]}
                          </Text>
                          {selected ? (
                            <View style={styles.check}>
                              <Check
                                color="#ffffff"
                                size={10}
                                strokeWidth={3}
                              />
                            </View>
                          ) : null}
                        </Gradient3D>
                      );
                    }}
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </MotionModal>
    </>
  );
}

const styles = StyleSheet.create({
  // `bg-primary absolute right-0.5 bottom-0.5 size-3.5 rounded-full`.
  check: {
    alignItems: "center",
    backgroundColor: PRIMARY,
    borderRadius: 7,
    bottom: 2,
    height: 14,
    justifyContent: "center",
    position: "absolute",
    right: 2,
    width: 14,
  },
  choice: { flex: 1, minWidth: 0 },
  choiceSurface: { alignItems: "center", height: 46, justifyContent: "center" },
  choiceEmoji: { fontSize: 22 },
  grid: { flexDirection: "row", gap: 6 },
  heading: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
    paddingHorizontal: 8,
    paddingTop: 4,
  },
  headingLabel: { fontFamily: "SofiaProReg", fontSize: 12 },
  headingText: { fontFamily: "SofiaProMed", fontSize: 12 },
  panel: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 8,
    position: "absolute",
  },
  triggerFrame: { borderRadius: 14, borderWidth: 1, margin: 2 },
  trigger: {
    alignItems: "center",
    flexDirection: "row",
    gap: 5,
    height: 38,
    paddingHorizontal: 9,
  },
  triggerEmoji: { fontSize: 18, lineHeight: 24, includeFontPadding: false },
});
