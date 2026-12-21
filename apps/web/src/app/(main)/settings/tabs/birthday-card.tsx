"use client";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { Label } from "@asm/ui/shadui/label";
import { useState } from "react";

import { useNetworkSettings } from "@/hooks/feed/use-network-settings";

async function fetchBirthday() {
  const response = await fetch("/api/users/me/birthday", {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error("Birthday unavailable");
  }
  const data: unknown = await response.json();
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
    <section className="surface-3d space-y-3 p-4">
      <Label htmlFor="account-birthday">Account birthday</Label>
      <p className="text-muted-foreground text-sm">{birthdayHelp}</p>
      {preferences.birthdayChangesLeft === undefined ? null : (
        <Button
          variant="premium-neutral"
          disabled={loading || isSaving}
          onClick={reveal}
        >
          {saved ? "Hide birthday" : "View birthday"}
        </Button>
      )}
      {issue || saved ? (
        <p aria-live="polite">
          {issue ? "Couldn’t load your birthday. Try again." : saved}
        </p>
      ) : null}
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
            disabled={loading || isSaving || !birthday}
            onClick={saveBirthday}
          >
            Save birthday
          </Button>
        </div>
      )}
    </section>
  );
}
