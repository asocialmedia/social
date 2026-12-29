// Native port of web's `network-panels/moderation-panel.tsx`: Explicit content
// and Not interested.
import {
  labelChoices,
  labelGroups,
  labelerDid,
} from "@asm/protocols/discovery";
import { Shield, Sparkles } from "lucide-react-native";
import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { themeText } from "@/components/surface/recipes";
import {
  SettingsCard,
  SettingsWell,
  SettingsSubcard,
  SettingsButton,
  SettingsInput,
  SettingsSwitch,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { explicitPreferenceAction } from "../../lib/explicit-preference";
import { TopicPicker } from "../topic-picker";
import type { NetworkPanelProps } from "./panel-props";
import { PanelSection, SettingsPill, panelStyles } from "./panel-ui";

export function ModerationPanel({
  persona,
  preferences,
  profile,
  save,
}: NetworkPanelProps) {
  const { isDark, theme } = useAppTheme();
  const text = themeText(isDark);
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
  const [labeler, setLabeler] = useState("");
  const overrides = preferences.blueskyLabels?.labelers ?? [];
  const newDid = labelerDid.safeParse(labeler).data;
  const valid = Boolean(
    newDid &&
    (overrides.length < 8 || overrides.some((item) => item.did === newDid))
  );
  const removeLabeler = (did: string) =>
    save({
      ...preferences,
      blueskyLabels: {
        ...preferences.blueskyLabels,
        labelers: overrides.filter((item) => item.did !== did),
      },
    });
  const updateLabeler = (visibility: (typeof labelChoices)[number]) => {
    if (!valid || !newDid) {
      return;
    }
    void save({
      ...preferences,
      blueskyLabels: {
        ...preferences.blueskyLabels,
        labelers: [
          ...overrides.filter((item) => item.did !== newDid),
          { did: newDid, visibility },
        ],
      },
    });
    setLabeler("");
  };
  const avoided = preferences.avoidedTopics;

  return (
    <>
      <PanelSection
        description={
          preferences.adultEligible
            ? "Media warnings still appear before content is revealed."
            : "Manage your private birthday in Settings → Account. Explicit content stays off unless you’re 18 or older."
        }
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
        icon={Shield}
        iconTone="bluesky"
        title="Bluesky labels"
        id="settings-network-bluesky-labels"
        description="Choose how labeled posts and profiles appear. Access restrictions and explicit content settings still apply."
      >
        {labelGroups.map(({ key, title }) => (
          <View key={key} className="gap-2">
            <Text style={{ color: text.foreground }}>{title}</Text>
            <SettingsWell style={{ flexDirection: "row", gap: 5, padding: 5 }}>
              {labelChoices.map((choice) => {
                const selected =
                  (preferences.blueskyLabels?.[key] ?? "hide") === choice;
                return (
                  <View key={choice} className="flex-1">
                    <SettingsButton
                      block
                      radius={9}
                      selected={selected}
                      size="sm"
                      tone={selected ? "bluesky" : "surface"}
                      label={choice.charAt(0).toUpperCase() + choice.slice(1)}
                      onPress={() =>
                        save({
                          ...preferences,
                          blueskyLabels: {
                            ...preferences.blueskyLabels,
                            [key]: choice,
                          },
                        })
                      }
                    />
                  </View>
                );
              })}
            </SettingsWell>
          </View>
        ))}
        <SettingsWell style={{ gap: 12, padding: 12 }}>
          <Text style={{ color: text.foreground, fontFamily: "SofiaProBold" }}>
            Labeler overrides · {overrides.length}/8
          </Text>
          <Text style={{ color: text.muted }}>
            Enter a labeler’s DID to set a rule for its advisory labels.
          </Text>
          {overrides.map((item) => (
            <SettingsSubcard
              style={{
                flexDirection: "row",
                gap: 8,
                padding: 10,
                alignItems: "center",
              }}
              key={item.did}
            >
              <Text style={{ color: text.foreground }} className="flex-1">
                {item.did} · {item.visibility}
              </Text>
              <SettingsButton
                size="sm"
                tone="gray"
                label="Remove"
                onPress={() => removeLabeler(item.did)}
              />
            </SettingsSubcard>
          ))}
          <SettingsInput
            label="Labeler DID"
            placeholder="did:plc:…"
            value={labeler}
            maxLength={512}
            onChangeText={setLabeler}
          />
          {labeler.trim() ? (
            <View className="flex-row flex-wrap gap-2">
              {labelChoices.map((choice) => (
                <SettingsButton
                  key={choice}
                  label={choice.charAt(0).toUpperCase() + choice.slice(1)}
                  tone="gray"
                  size="sm"
                  disabled={!valid}
                  onPress={() => updateLabeler(choice)}
                />
              ))}
            </View>
          ) : null}
        </SettingsWell>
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
