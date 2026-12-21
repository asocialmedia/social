"use client";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { Label } from "@asm/ui/shadui/label";
import { useState } from "react";

import { useNetworkSettings } from "@/hooks/feed/use-network-settings";

export function BirthdayCard() {
  const {
    settings: { preferences },
    ready,
    isSaving,
    save,
  } = useNetworkSettings();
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
    <section className="surface-3d space-y-3 p-4">
      <Label htmlFor="account-birthday">Account birthday</Label>
      <p className="text-muted-foreground text-sm">{birthdayHelp}</p>
      {locked ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <Input
            className="w-auto grow"
            type="date"
            id="account-birthday"
            value={birthday}
            onChange={(event) => setBirthday(event.target.value)}
          />
          <Button
            variant="premium"
            disabled={isSaving || !birthday}
            onClick={saveBirthday}
          >
            Save birthday
          </Button>
        </div>
      )}
    </section>
  );
}
