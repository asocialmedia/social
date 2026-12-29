// Post-mode alt text editor, 1:1 port of web's alt-text-panel.tsx: one
// premium-input bar under the attachment grid holding the description field
// (max 1000 chars), the amber "Auto" button (Zeph mark, "Analyzing..."
// while GET /api/media/:id/alt runs), a dismiss X and the orange "Done".
// Saving PATCHes the media's alt text right away, like web's setAltText.
import { Image } from "expo-image";
import { X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import zephImage from "@/assets/images/zeph.png";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  btnGray,
  ORANGE_GRADIENT,
  premiumInput,
  themeText,
} from "@/components/surface/recipes";
import { suggestAltText } from "@/features/media-upload/lib/upload-api";
import type { DraftAttachment } from "@/features/media-upload/state/attachment-store";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { useAppTheme } from "@/theme";

import {
  altSuggestToastCopy,
  classifyAltSuggest,
} from "../lib/alt-text-suggest";

const AUTO_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.4), 0 0 0 1px rgba(234, 88, 12, 0.6), 0 1px 1px rgba(255, 255, 255, 0.2), 0 2px 4px rgba(0, 0, 0, 0.15)";
const DONE_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(170, 60, 0, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 2px 4px rgba(0, 0, 0, 0.12)";

export function AltTextPanel({
  attachment,
  onClose,
  onSave,
}: {
  attachment: DraftAttachment;
  onClose: () => void;
  onSave: (altText: string) => void;
}) {
  const { isDark, theme } = useAppTheme();
  const text = themeText(isDark);
  const [draft, setDraft] = useState(attachment.altText);
  const [focused, setFocused] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const input = premiumInput(isDark, focused);

  // Full toast matrix from web's handleAutoAltText: every analysis outcome
  // tells the writer what happened instead of failing silently.
  const runAuto = async () => {
    if (!attachment.mediaId) {
      toast(altSuggestToastCopy(classifyAltSuggest({})));
      return;
    }
    if (analyzing) {
      return;
    }
    setAnalyzing(true);
    try {
      const result = await suggestAltText(attachment.mediaId);
      const outcome = classifyAltSuggest({ result });
      if (outcome.kind === "success") {
        setDraft(outcome.suggestion);
      }
      toast(altSuggestToastCopy(outcome));
    } catch (error) {
      const outcome = classifyAltSuggest({ error });
      toast(altSuggestToastCopy(outcome));
      logWarn("composer.alt_suggest_failed", {
        reason: error instanceof Error ? error.message : "unknown",
      });
    }
    setAnalyzing(false);
  };

  const gray = btnGray(isDark).resting;
  return (
    <View
      style={[
        styles.bar,
        { backgroundColor: input.background, boxShadow: input.shadows },
      ]}
    >
      <TextInput
        accessibilityLabel="Alt text"
        autoFocus
        maxLength={1000}
        multiline
        onBlur={() => setFocused(false)}
        onChangeText={setDraft}
        onFocus={() => setFocused(true)}
        placeholder="Write a description so everyone can follow along…"
        placeholderTextColor={input.placeholder}
        style={[styles.field, { color: input.text }]}
        value={draft}
      />
      <View style={[styles.footer, { borderTopColor: theme.cardBorder }]}>
        <View style={styles.footerLeft}>
          {attachment.mediaId ? (
            <Pressable
              accessibilityLabel="Auto-generate alt text from speech and text detection"
              accessibilityRole="button"
              disabled={analyzing}
              onPress={() => {
                void runAuto();
              }}
              style={({ pressed }) => [
                styles.auto,
                { boxShadow: AUTO_SHADOWS },
                pressed && styles.pressed,
                analyzing && styles.disabled,
              ]}
            >
              {analyzing ? (
                <Spinner3D size={14} />
              ) : (
                <Image
                  accessibilityLabel=""
                  contentFit="contain"
                  source={zephImage}
                  style={styles.zeph}
                />
              )}
              <Text style={styles.autoText}>
                {analyzing ? "Analyzing..." : "Auto"}
              </Text>
            </Pressable>
          ) : null}
          <Text style={[styles.counter, { color: text.muted }]}>
            {draft.length}/1000
          </Text>
        </View>
        <View style={styles.footerRight}>
          <Pressable
            accessibilityLabel="Dismiss alt text editor"
            accessibilityRole="button"
            onPress={onClose}
          >
            {({ pressed }) => (
              <Gradient3D
                colors={gray.colors}
                radius={9999}
                shadows={gray.shadows}
                style={[styles.cancel, pressed && styles.pressed]}
              >
                <X color={text.foreground} size={14} />
                <Text style={[styles.cancelText, { color: text.foreground }]}>
                  Cancel
                </Text>
              </Gradient3D>
            )}
          </Pressable>
          <Pressable
            accessibilityLabel="Save alt text"
            accessibilityRole="button"
            onPress={() => onSave(draft.trim())}
          >
            {({ pressed }) => (
              <Gradient3D
                colors={ORANGE_GRADIENT}
                radius={9999}
                shadows={DONE_SHADOWS}
                style={[styles.done, pressed && styles.pressed]}
              >
                <Text style={styles.doneText}>Done</Text>
              </Gradient3D>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  auto: {
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.16)",
    borderRadius: 9999,
    flexDirection: "row",
    gap: 6,
    height: 32,
    paddingHorizontal: 12,
  },
  autoText: {
    color: "#fb923c",
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  bar: {
    borderRadius: 16,
    gap: 8,
    marginTop: 12,
    padding: 12,
  },
  cancel: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    height: 32,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  cancelText: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  counter: {
    fontFamily: "SofiaProReg",
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  disabled: {
    opacity: 0.5,
  },
  done: {
    alignItems: "center",
    height: 32,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  doneText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  field: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    lineHeight: 20,
    maxHeight: 112,
    minHeight: 44,
    padding: 0,
    width: "100%",
  },
  footer: {
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
    paddingTop: 8,
  },
  footerLeft: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minWidth: 0,
  },
  footerRight: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    marginLeft: "auto",
  },
  pressed: {
    transform: [{ translateY: 1 }],
  },
  zeph: {
    height: 16,
    width: 16,
  },
});
