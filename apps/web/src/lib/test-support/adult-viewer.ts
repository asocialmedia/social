import { readNetworkPreferences, saveNetworkPreferences } from "@asm/db";

export async function setAdultBirthday(userId: string) {
  const current = await readNetworkPreferences(userId);
  if (!current.preferences.adultEligible) {
    await saveNetworkPreferences(
      userId,
      {
        ...current.preferences,
        birthdayInput: "1990-01-01",
        showExplicitContent: false,
      },
      current.revision
    );
  }
}
