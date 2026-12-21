// Native port of web's `network-panels/moderation-panel.tsx`: Explicit content
// and Not interested.
import { Shield, Sparkles } from "lucide-react-native";
import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { themeText } from "@/components/surface/recipes";
import {
  SettingsInput,
  SettingsCard,
  SettingsButton,
  SettingsSwitch,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { explicitPreferenceAction } from "../../lib/explicit-preference";
import { TopicPicker } from "../topic-picker";
import type { NetworkPanelProps } from "./panel-props";
import { PanelSection, SettingsPill, panelStyles } from "./panel-ui";

export function ModerationPanel({
  isSaving,
  persona,
  preferences,
  profile,
  save,
}: NetworkPanelProps) {
  const { isDark, theme } = useAppTheme();
  const text = themeText(isDark);
  const [birthday, setBirthday] = useState("");
  const locked = preferences.birthdayChangesLeft === 0;
  const birthdayHelp = `Enter the birthday of the person using this account. Only you can see it. ${
    preferences.birthdayChangesLeft === undefined
      ? "You can correct it twice after saving."
      : `Birthday saved. Corrections left: ${preferences.birthdayChangesLeft}.`
  }`;
  function saveBirthday() {
    void save({
      ...preferences,
      birthdayInput: birthday,
      showExplicitContent: false,
    });
    setBirthday("");
  }
  const [confirming, setConfirming] = useState(false);
  const websiteOnly = Platform.OS === "ios" && !preferences.showExplicitContent;
  function changeExplicit(requested: boolean, confirmed = false) {
    const action = explicitPreferenceAction(
      Platform.OS,
      preferences.showExplicitContent,
      requested,
      confirmed
    );
    setConfirming(action === "confirm");
    if (action === "show" || action === "hide") {
      void save({ ...preferences, showExplicitContent: action === "show" });
    }
  }
  const avoided = preferences.avoidedTopics;

  return (
    <>
      <SettingsCard style={{ gap: 12 }}>
        <Text style={[styles.switchLabel, { color: text.foreground }]}>
          Account birthday
        </Text>
        <Text style={[panelStyles.muted, { color: text.muted }]}>
          {birthdayHelp}
        </Text>
        {locked ? null : (
          <>
            <SettingsInput
              label="Birthday (YYYY-MM-DD)"
              placeholder="YYYY-MM-DD"
              maxLength={10}
              value={birthday}
              onChangeText={setBirthday}
            />
            <SettingsButton
              label="Save birthday"
              disabled={isSaving || birthday.length !== 10}
              onPress={saveBirthday}
            />
          </>
        )}
      </SettingsCard>
      <PanelSection
        description="Media warnings still appear before content is revealed."
        icon={Shield}
        id="settings-network-explicit"
        title="Explicit content"
      >
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Text style={[styles.switchLabel, { color: text.foreground }]}>
              Show explicit content (18+)
            </Text>
            <Text
              style={[
                panelStyles.muted,
                styles.switchHint,
                { color: text.muted },
              ]}
            >
              {websiteOnly
                ? "Hidden. Adults can change this preference on the Asocialmedia website under Settings → Network → Moderation."
                : "Off by default. Applies to Home, Explore, Gusts and profiles on all your devices."}
            </Text>
          </View>
          <SettingsSwitch
            accessibilityLabel="Show explicit content (18+)"
            disabled={!preferences.adultEligible || websiteOnly || confirming}
            onValueChange={(checked) => changeExplicit(checked)}
            value={preferences.showExplicitContent}
          />
        </View>
        {confirming && !websiteOnly && !preferences.showExplicitContent ? (
          <SettingsCard style={styles.confirmCard}>
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.confirmText, { color: text.foreground }]}
            >
              Only show explicit content if you’re 18 or older. This applies
              across your devices.
            </Text>
            <View style={styles.confirmActions}>
              <SettingsButton
                tone="gray"
                size="sm"
                label="Keep hidden"
                onPress={() => setConfirming(false)}
              />
              <SettingsButton
                size="sm"
                label="I’m 18 or older · Show content"
                onPress={() => changeExplicit(true, true)}
              />
            </View>
          </SettingsCard>
        ) : null}
      </PanelSection>

      <PanelSection
        count={avoided.length ? `${avoided.length} of 64` : undefined}
        description="Hide matching topics and compound tags from every feed."
        icon={Sparkles}
        id="settings-network-avoid"
        title="Not interested"
      >
        <View style={panelStyles.body}>
          <TopicPicker
            disabled={false}
            label="Topic to avoid"
            limit={64}
            onToggle={(topic) => {
              void save({
                ...preferences,
                avoidedTopics: avoided.includes(topic)
                  ? avoided.filter((entry) => entry !== topic)
                  : [...avoided, topic].slice(0, 64),
              });
            }}
            selected={avoided}
          />
          {avoided.length ? (
            <View accessibilityLabel="Avoided topics" style={panelStyles.wrap}>
              {avoided.map((topic) => (
                <SettingsPill
                  key={topic}
                  label={topic}
                  onRemove={() => {
                    void save({
                      ...preferences,
                      avoidedTopics: avoided.filter((value) => value !== topic),
                    });
                  }}
                />
              ))}
            </View>
          ) : (
            <Text style={[panelStyles.muted, { color: text.muted }]}>
              Nothing hidden yet. A topic such as furry also hides furryart and
              similar tagged formats.
            </Text>
          )}
          <View
            accessibilityLiveRegion="polite"
            style={[panelStyles.divider, { borderTopColor: theme.dividerLine }]}
          >
            <Text style={[panelStyles.muted, { color: text.muted }]}>
              {persona.avoidedTopics.length
                ? `Showing less in ${profile.name} from mutes and downvotes: ${persona.avoidedTopics.join(", ")}.`
                : "Mutes, downvotes, and Not interested teach this profile what to show less of."}
            </Text>
            <Text style={[panelStyles.muted, { color: text.muted }]}>
              Learned preferences fade over 30 days. Add a learned topic above
              to hide it explicitly.
            </Text>
          </View>
        </View>
      </PanelSection>
    </>
  );
}

const styles = StyleSheet.create({
  confirmActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  confirmCard: { gap: 12, marginTop: 12 },
  confirmText: { fontFamily: "SofiaProReg", fontSize: 13, lineHeight: 19 },
  switchCopy: { flex: 1, minWidth: 0 },
  switchHint: { marginTop: 4 },
  switchLabel: { fontFamily: "SofiaProMed", fontSize: 14 },
  switchRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 16,
    justifyContent: "space-between",
    paddingHorizontal: 12,
  },
});
