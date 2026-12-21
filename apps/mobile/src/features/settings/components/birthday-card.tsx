import { useState } from "react";
import { Text } from "react-native";

import { themeText } from "@/components/surface/recipes";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useAppTheme } from "@/theme";

import { SettingsInput, SettingsButton, SettingsCard } from "./settings-ui";

export function BirthdayCard() {
  const {
    settings: { preferences },
    ready,
    isSaving,
    save,
  } = useNetworkSettings();
  const { isDark } = useAppTheme();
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

  if (!ready) {
    return null;
  }
  return (
    <SettingsCard style={{ gap: 12 }}>
      <Text
        style={[
          { fontSize: 16, fontWeight: "600" },
          { color: text.foreground },
        ]}
      >
        Account birthday
      </Text>
      <Text style={[{ fontSize: 14, lineHeight: 20 }, { color: text.muted }]}>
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
  );
}
