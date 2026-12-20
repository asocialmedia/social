import { topicChartRows } from "@asm/ui/lib/topic-chart";
import { useState } from "react";
import { Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
} from "@/components/surface/recipes";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function TopicChart({
  topics,
  strengths,
  related = false,
}: {
  topics: string[];
  strengths?: number[];
  related?: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const rows = topicChartRows(topics, strengths);
  const scored = rows[0]?.strength !== undefined;
  const muted = {
    color: theme.dividerText,
    fontFamily: "SofiaProReg",
    fontSize: 12,
  };
  return (
    <View style={{ gap: 12 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <Text style={[muted, { flexGrow: 1, flexShrink: 1 }]}>
          {scored
            ? "Relative strength · strongest topic = 100"
            : "Ranked by strength"}
        </Text>
        {rows.length > 6 ? (
          <SettingsButton
            tone="gray"
            size="sm"
            label={expanded ? "Show less" : `All ${rows.length} topics`}
            onPress={() => setExpanded(!expanded)}
          />
        ) : null}
      </View>
      {(expanded ? rows : rows.slice(0, 6)).map(
        ({ topic, strength }, index) => (
          <View
            key={topic}
            accessible
            accessibilityLabel={
              strength === undefined
                ? topic
                : `${topic}, strength ${strength} out of 100`
            }
            style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            <Text style={[muted, { minWidth: 16, textAlign: "right" }]}>
              {index + 1}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                {
                  color: theme.inputText,
                  fontFamily: "SofiaProMed",
                  fontSize: 14,
                },
                scored ? { width: "30%", maxWidth: 160 } : { flex: 1 },
              ]}
            >
              {topic}
            </Text>
            {strength === undefined ? null : (
              <>
                <View
                  style={{
                    flex: 1,
                    height: 14,
                    padding: 3,
                    borderRadius: 10,
                    backgroundColor: isDark ? "#181818" : "#e5e7eb",
                    boxShadow:
                      "inset 0 1px 3px rgba(0,0,0,0.24), 0 1px 0 rgba(255,255,255,0.14)",
                  }}
                >
                  {strength > 0 ? (
                    <Gradient3D
                      colors={
                        related ? ["#159dff", "#0866df"] : ORANGE_GRADIENT
                      }
                      shadows={
                        related
                          ? "inset 0 0 0 1px rgba(255,255,255,0.35), 0 0 0 1px #0758bf"
                          : orangeSurfaceShadows(isDark)
                      }
                      style={{ height: 8, width: `${strength}%` }}
                    />
                  ) : null}
                </View>
                <Text
                  style={{
                    minWidth: 26,
                    fontFamily: "SofiaProBold",
                    fontSize: 12,
                    color: theme.inputText,
                    textAlign: "right",
                  }}
                >
                  {strength}
                </Text>
              </>
            )}
          </View>
        )
      )}
    </View>
  );
}
