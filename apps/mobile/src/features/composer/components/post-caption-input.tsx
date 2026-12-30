import { useEffect, useState } from "react";
import type { ComponentProps } from "react";
import { Platform, StyleSheet, TextInput, View } from "react-native";

import { runAfterIdle } from "@/lib/lifecycle/after-idle";
import { useStartupPresented } from "@/lib/lifecycle/startup-context";

import InlineRichInput from "./inline-rich-input";

// Starting Android WebView for an empty caption blocks the UI thread while
// the first feed rows are being laid out. Keep the field tappable throughout.
export function PostCaptionInput(
  props: ComponentProps<typeof InlineRichInput>
) {
  const presented = useStartupPresented();
  const [phase, setPhase] = useState<
    "direct" | "waiting" | "mounting" | "editing" | "ready"
  >(() =>
    Platform.OS === "android" && !presented && !props.autoFocus && !props.value
      ? "waiting"
      : "direct"
  );

  useEffect(() => {
    if (presented && phase === "waiting") {
      return runAfterIdle(() => {
        setPhase((current) => (current === "waiting" ? "mounting" : current));
      });
    }
  }, [phase, presented]);

  if (phase === "direct") {
    return <InlineRichInput {...props} />;
  }

  // Android won't reliably transfer a tap to a WebView that hasn't loaded.
  // Keep the same native input and keyboard until that editing session ends.
  return (
    <View>
      {phase === "ready" ? null : (
        <TextInput
          accessibilityLabel={props.label}
          editable={props.editable}
          multiline
          onBlur={() => {
            setPhase("mounting");
            void props.onFocusChange(false);
          }}
          onChangeText={(text) => {
            void props.onChange(text, { start: text.length, end: text.length });
          }}
          onFocus={() => {
            setPhase("editing");
            void props.onFocusChange(true);
          }}
          onSelectionChange={({ nativeEvent }) => {
            void props.onSelectionChange(nativeEvent.selection);
          }}
          placeholder={props.placeholder}
          placeholderTextColor={props.placeholderColor}
          selection={props.selection ?? undefined}
          style={[styles.field, { color: props.color }]}
          value={props.value}
        />
      )}
      {phase === "mounting" || phase === "ready" ? (
        <View
          accessibilityElementsHidden={phase !== "ready"}
          importantForAccessibility={
            phase === "ready" ? "auto" : "no-hide-descendants"
          }
          pointerEvents={phase === "ready" ? "auto" : "none"}
          style={phase === "ready" ? undefined : styles.preparing}
        >
          <InlineRichInput
            {...props}
            onHeightChange={(height) => {
              setPhase((current) =>
                current === "mounting" ? "ready" : current
              );
              return props.onHeightChange(height);
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    fontFamily: "SofiaProReg",
    fontSize: 15,
    lineHeight: 24,
    minHeight: 24,
    maxHeight: 296,
    padding: 0,
    includeFontPadding: false,
  },
  preparing: { ...StyleSheet.absoluteFill, opacity: 0 },
});
