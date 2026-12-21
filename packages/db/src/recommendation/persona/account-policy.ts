import {
  defaultNetworkPreferences,
  networkPreferencesSchema,
} from "@asm/protocols/discovery";

import prisma from "../../prisma";
import { adult, readAge } from "./age";

export async function readAccountPolicy(userId: string) {
  const row = await prisma.orm.public.Users.select(
    "networkPreferences",
    "networkPreferencesRevision"
  )
    .where({ id: userId })
    .first();
  if (!row) {
    throw new Error("Account not found");
  }
  const parsed = networkPreferencesSchema.safeParse(row.networkPreferences);
  const age = readAge(row.networkPreferences);
  const preferences = parsed.success
    ? parsed.data
    : defaultNetworkPreferences();
  delete preferences.birthdayInput;
  preferences.adultEligible = adult(age);
  preferences.birthdayChangesLeft = age ? 2 - age.edits : undefined;
  preferences.showExplicitContent &&= preferences.adultEligible;
  return {
    age,
    preferences,
    revision: row.networkPreferencesRevision,
  };
}

export async function readNetworkPreferences(userId: string) {
  const { preferences, revision } = await readAccountPolicy(userId);
  return { preferences, revision };
}

export async function canReadMature(userId: string) {
  if (!userId) {
    return false;
  }
  const { preferences } = await readNetworkPreferences(userId);
  return preferences.showExplicitContent;
}
