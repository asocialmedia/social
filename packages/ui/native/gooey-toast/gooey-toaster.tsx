import { useLayoutEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GooeyToast } from "./gooey-toast";
import { resolvePlacement } from "./internal";
import { alignToast } from "./layout";
import { dismissToast, timeoutKey } from "./store";
import type { ToastRecord } from "./store";
import { TOAST_POSITIONS } from "./types";
import type { ToastPosition } from "./types";
import { attachViewport, pauseStack, resumeStack } from "./viewport";

export interface GooeyToasterProps {
  offset?:
    | number
    | Partial<Record<"top" | "right" | "bottom" | "left", number>>;
  position?: ToastPosition;
}

export function GooeyToaster({ offset, position }: GooeyToasterProps) {
  const insets = useSafeAreaInsets();
  const [stack, setStack] = useState<{
    records: ToastRecord[];
    paused: boolean;
  }>({ records: [], paused: false });
  useLayoutEffect(
    () =>
      attachViewport({
        position,
        render: (next, touched) => setStack({ records: next, paused: touched }),
      }),
    [position]
  );

  const { records, paused } = stack;
  if (!records.length) {
    return null;
  }
  const inset = (edge: keyof typeof insets) =>
    insets[edge] +
    (typeof offset === "number" ? offset : 12 + (offset?.[edge] ?? 0));

  return (
    <View pointerEvents="box-none" style={styles.container}>
      {TOAST_POSITIONS.map((placement) => {
        const items = records.filter((record) => record.position === placement);
        if (!items.length) {
          return null;
        }
        const { edge, align } = resolvePlacement(placement);
        return (
          <View
            key={placement}
            pointerEvents="box-none"
            style={[
              styles.viewport,
              {
                alignItems: alignToast(align),
                [edge]: inset(edge),
                flexDirection: edge === "top" ? "column-reverse" : "column",
                left: align === "left" ? inset("left") : insets.left + 12,
                right: align === "right" ? inset("right") : insets.right + 12,
              },
            ]}
          >
            {items.map((record) => (
              <GooeyToast
                key={timeoutKey(record)}
                onDismiss={dismissToast}
                onPressIn={pauseStack}
                onPressOut={resumeStack}
                paused={paused}
                record={record}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { ...StyleSheet.absoluteFill, zIndex: 9999 },
  viewport: { gap: 12, position: "absolute" },
});
