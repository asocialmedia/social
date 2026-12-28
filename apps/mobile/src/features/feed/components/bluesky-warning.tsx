import { blueskyLabelDecision } from "@asm/protocols/discovery";
import type { BlueskyContentLabels } from "@asm/protocols/discovery";
import type { ReactNode } from "react";
import { useState } from "react";
import { Text, View } from "react-native";

import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

interface WarningProps {
  item: BlueskyContentLabels;
  children: ReactNode;
}

function LabeledContent({ item, children }: WarningProps) {
  const { theme } = useAppTheme();
  const network = useNetworkSettings();
  const [revealed, setRevealed] = useState("");
  const { visibility, labels } = blueskyLabelDecision(
    item,
    network.settings.preferences.blueskyLabels
  );
  if (!network.ready || visibility === "hide") {
    return (
      <Text className="p-4" style={{ color: theme.dividerText }}>
        Hidden by your Bluesky label settings.
      </Text>
    );
  }
  if (visibility === "show") {
    return children;
  }
  const key = JSON.stringify([network.viewer, network.scope, labels]);
  const open = key === revealed;
  return (
    <>
      <View className="flex-row flex-wrap items-center justify-between gap-3 p-4">
        <Text className="shrink" style={{ color: theme.dividerText }}>
          Bluesky warning · {labels.join(", ")}
        </Text>
        <SettingsButton
          tone="gray"
          size="sm"
          onPress={() => setRevealed(open ? "" : key)}
          label={open ? "Hide" : "Show content"}
        />
      </View>
      {open ? children : null}
    </>
  );
}

export function BlueskyWarning(props: WarningProps) {
  return blueskyLabelDecision(props.item).visibility === "show" ? (
    props.children
  ) : (
    <LabeledContent {...props} />
  );
}
