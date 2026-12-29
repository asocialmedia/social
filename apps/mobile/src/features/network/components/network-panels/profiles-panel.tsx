// Native port of web's `network-panels/profiles-panel.tsx`.
import { randomUUID } from "expo-crypto";
import { Brain, Check, Plus, Trash2 } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { showDialog } from "@/components/feedback/dialog-queue";
import { themeText } from "@/components/surface/recipes";
import {
  SettingsButton,
  SettingsCard,
  SettingsCardHeading,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { SectionAnchor } from "@/features/settings/lib/settings-scroll";
import { useAppTheme } from "@/theme";

import type { NetworkPanelProps } from "./panel-props";

export function ProfilesPanel({
  isSaving,
  preferences,
  profile,
  save,
}: NetworkPanelProps) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const [profileName, setProfileName] = useState("");
  const canCreate =
    !isSaving && Boolean(profileName.trim()) && preferences.profiles.length < 8;

  const create = () => {
    if (!profileName.trim() || preferences.profiles.length >= 8) {
      return;
    }
    const created = {
      id: randomUUID(),
      interests: [],
      name: profileName.trim(),
    };
    void save({
      ...preferences,
      activeProfileId: created.id,
      profiles: [...preferences.profiles, created],
    });
    setProfileName("");
  };

  return (
    <SectionAnchor id="settings-network-profiles" tab="network">
      <SettingsCard style={styles.card}>
        <SettingsCardHeading
          description="Different sides of you, with their own interests and recent activity."
          icon={Brain}
          title="Recommendation profiles"
        />
        <View accessibilityLabel="Recommendation profiles" style={styles.wrap}>
          {preferences.profiles.map((entry) => {
            const selected = entry.id === profile.id;
            return (
              <SettingsButton
                key={entry.id}
                selected={selected}
                label={entry.name}
                leadingIcon={selected ? Check : undefined}
                tone={selected ? "primary" : "gray"}
                size="sm"
                onPress={() => {
                  if (!selected) {
                    void save({ ...preferences, activeProfileId: entry.id });
                  }
                }}
              />
            );
          })}
        </View>
        <Text style={[styles.note, { color: text.muted }]}>
          Related topics for {profile.name}
        </Text>
        <View accessibilityLabel="Related topics" style={styles.wrap}>
          {(
            [
              ["focused", "Focused"],
              ["adaptive", "Adaptive"],
              ["broad", "Broader"],
            ] as const
          ).map(([value, label]) => {
            const selected = (profile.exploration ?? "adaptive") === value;
            const choose = () => {
              if (!selected && !isSaving) {
                void save({
                  ...preferences,
                  profiles: preferences.profiles.map((entry) =>
                    entry.id === profile.id
                      ? { ...entry, exploration: value }
                      : entry
                  ),
                });
              }
            };
            return (
              <SettingsButton
                key={value}
                disabled={isSaving}
                selected={selected}
                tone={selected ? "primary" : "gray"}
                size="sm"
                label={label}
                onPress={choose}
              />
            );
          })}
        </View>
        <Text style={[styles.note, { color: text.muted }]}>
          Focused skips related suggestions. Adaptive learns from your activity.
          Broader makes more room for related posts.
        </Text>
        <View style={styles.createRow}>
          <View style={styles.createInput}>
            <SettingsInput
              autoCapitalize="words"
              hideLabel
              label="New recommendation profile name"
              maxLength={40}
              onChangeText={setProfileName}
              placeholder="New profile name"
              value={profileName}
            />
          </View>
          <SettingsButton
            disabled={!canCreate}
            label="Create"
            leadingIcon={Plus}
            onPress={create}
          />
        </View>
        {preferences.profiles.length > 1 ? (
          <View style={styles.deleteRow}>
            <SettingsButton
              tone="danger"
              size="sm"
              leadingIcon={Trash2}
              label={`Delete ${profile.name}`}
              disabled={isSaving}
              onPress={() => {
                showDialog(
                  `Delete ${profile.name}?`,
                  "Its chosen interests and learned activity will be removed.",
                  [
                    { style: "cancel", text: "Cancel" },
                    {
                      onPress: () => {
                        const profiles = preferences.profiles.filter(
                          (entry) => entry.id !== profile.id
                        );
                        void save({
                          ...preferences,
                          activeProfileId: profiles[0]?.id ?? "default",
                          profiles,
                        });
                      },
                      style: "destructive",
                      text: "Delete",
                    },
                  ]
                );
              }}
            />
          </View>
        ) : null}
        <Text style={[styles.note, { color: text.muted }]}>
          Chosen interests stay. Recent activity fades over 30 days. Switch
          profiles from Home’s feed settings.
        </Text>
      </SettingsCard>
    </SectionAnchor>
  );
}

const styles = StyleSheet.create({
  card: { gap: 16 },
  createInput: { flex: 1, minWidth: 0 },
  createRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  deleteRow: { alignItems: "flex-start" },
  note: { fontFamily: "SofiaProReg", fontSize: 12, lineHeight: 17 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
