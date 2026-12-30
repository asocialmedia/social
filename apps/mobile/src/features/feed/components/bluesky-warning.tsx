import { blueskyLabelDecision } from "@asm/protocols/discovery";
import type { BlueskyContentLabels } from "@asm/protocols/discovery";
import { ShieldAlert } from "lucide-react-native";
import type { ReactNode } from "react";
import { useState } from "react";
import { Text, View } from "react-native";

import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import {
  SettingsButton,
  SettingsSubcard,
  SettingsDialogIcon,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

interface WarningProps {
  item: BlueskyContentLabels;
  contentKey?: string;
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
      <Text
        className="font-sofiaProSoft p-4"
        style={{ color: theme.dividerText }}
      >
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
      <SettingsSubcard
        style={{
          margin: 12,
          padding: 14,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 12,
        }}
      >
        <SettingsDialogIcon icon={ShieldAlert} />
        <View style={{ flex: 1, minWidth: 100 }}>
          <Text style={{ color: theme.inputText, fontFamily: "SofiaProBold" }}>
            Bluesky warning
          </Text>
          <Text
            className="font-sofiaProSoft shrink"
            style={{ color: theme.dividerText }}
          >
            {labels.join(", ")}
          </Text>
        </View>
        <SettingsButton
          tone="surface"
          size="sm"
          onPress={() => setRevealed(open ? "" : key)}
          label={open ? "Hide" : "Show content"}
        />
      </SettingsSubcard>
      {open ? children : null}
    </>
  );
}

export function BlueskyWarning(props: WarningProps) {
  return blueskyLabelDecision(props.item).visibility === "show" ? (
    props.children
  ) : (
    // Reset reveal consent per post without remounting unlabelled feed cards.
    <LabeledContent key={props.contentKey} {...props} />
  );
}
