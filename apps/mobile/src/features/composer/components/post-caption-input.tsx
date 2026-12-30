import { useEffect, useState } from "react";
import type { ComponentProps } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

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
    "direct" | "waiting" | "mounting" | "ready"
  >(() =>
    Platform.OS === "android" && !presented && !props.autoFocus && !props.value
      ? "waiting"
      : "direct"
  );
  const [focusRequested, setFocusRequested] = useState(false);

  useEffect(() => {
    if (presented && phase === "waiting") {
      return runAfterIdle(() => setPhase("mounting"));
    }
  }, [phase, presented]);

  if (phase === "direct") {
    return <InlineRichInput {...props} />;
  }

  return (
    <View style={styles.field}>
      {phase === "waiting" ? null : (
        <InlineRichInput
          {...props}
          autoFocus={focusRequested}
          onHeightChange={(height) => {
            setPhase("ready");
            return props.onHeightChange(height);
          }}
        />
      )}
      {phase === "ready" ? null : (
        <Pressable
          accessibilityLabel={props.label}
          accessibilityRole="button"
          onPress={() => {
            setFocusRequested(true);
            setPhase("mounting");
          }}
          style={StyleSheet.absoluteFill}
        >
          <Text
            numberOfLines={1}
            style={[styles.placeholder, { color: props.placeholderColor }]}
          >
            {props.value || props.placeholder}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 24 },
  placeholder: { fontFamily: "SofiaProReg", fontSize: 15, lineHeight: 24 },
});
