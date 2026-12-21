import { useState } from "react";
import { Text } from "react-native";

import { themeText } from "@/components/surface/recipes";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useAppTheme } from "@/theme";

import { SettingsInput, SettingsButton, SettingsCard } from "./settings-ui";

async function fetchBirthday() {
  const data = await networkRequest("/api/users/me/birthday");
  if (
    !data ||
    typeof data !== "object" ||
    !("birthday" in data) ||
    typeof data.birthday !== "string"
  ) {
    throw new Error("Birthday unavailable");
  }
  return data.birthday;
}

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
  const [saved, setSaved] = useState("");
  const [issue, setIssue] = useState(false);
  const [loading, setLoading] = useState(false);
  async function reveal() {
    setIssue(false);
    if (saved) {
      setSaved("");
      return;
    }
    setLoading(true);
    const date = await fetchBirthday().catch(() => null);
    setLoading(false);
    if (date) {
      setSaved(date);
    } else {
      setIssue(true);
    }
  }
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
    setSaved("");
    setIssue(false);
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
      {preferences.birthdayChangesLeft === undefined ? null : (
        <SettingsButton
          size="sm"
          tone="gray"
          disabled={loading || isSaving}
          label={saved ? "Hide birthday" : "View birthday"}
          onPress={reveal}
        />
      )}
      {issue || saved ? (
        <Text style={{ color: text.foreground }}>
          {issue ? "Couldn’t load your birthday. Try again." : saved}
        </Text>
      ) : null}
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
            disabled={loading || isSaving || birthday.length !== 10}
            onPress={saveBirthday}
          />
        </>
      )}
    </SettingsCard>
  );
}
