import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";

import { useAppTheme } from "@/theme";

const PREVIEW_LINES = 5;

// Measure the natural body inside the preview. The width can change with
// reply depth, and linked text, chips and Markdown all wrap differently.
export function EddieBody({
  children,
  lineHeight,
}: {
  children: ReactNode;
  lineHeight: number;
}) {
  const { theme } = useAppTheme();
  const { fontScale } = useWindowDimensions();
  const limit = Math.ceil(lineHeight * fontScale * PREVIEW_LINES) + 1;
  const [overflow, setOverflow] = useState(false);
  const [expanded, setExpanded] = useState(false);
  return (
    <View>
      <View
        style={expanded ? undefined : { maxHeight: limit, overflow: "hidden" }}
      >
        <View
          className="shrink-0"
          onLayout={({ nativeEvent }) => {
            const exceeds = nativeEvent.layout.height > limit;
            if (exceeds !== overflow) {
              setOverflow(exceeds);
            }
          }}
        >
          {children}
        </View>
      </View>
      {overflow ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="mt-1 self-start py-1"
          hitSlop={5}
          onPress={(event) => {
            event.stopPropagation();
            setExpanded((current) => !current);
          }}
        >
          <Text
            style={{
              color: theme.auxLink,
              fontFamily: "SofiaProMed",
              fontSize: 14,
            }}
          >
            {expanded ? "Show less" : "Show more"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
