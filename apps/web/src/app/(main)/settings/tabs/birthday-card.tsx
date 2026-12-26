"use client";
import {
  birthdayFields,
  birthdayHint,
  birthdayLabel,
  birthdayParts,
  birthdayPicker,
  changeBirthday,
  emptyBirthday,
  formatBirthday,
} from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { Label } from "@asm/ui/shadui/label";
import {
  Select,
  SelectContent,
  SelectTrigger,
  SelectItem,
  SelectValue,
} from "@asm/ui/shadui/select";
import {
  Cake,
  Eye,
  EyeOff,
  Pencil,
  LockKeyhole,
  CalendarCheck,
} from "lucide-react";
import { useState } from "react";

import {
  SettingsCard,
  SettingsCardHeading,
} from "@/components/settings/settings-section-card";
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
  const [parts, setParts] = useState(emptyBirthday);
  const [editing, setEditing] = useState(false);
  const { date, options } = birthdayPicker(parts);
  const [saved, setSaved] = useState("");
  const [issue, setIssue] = useState(false);
  const [loading, setLoading] = useState(false);
  async function reveal(edit = false) {
    setIssue(false);
    if (saved && !edit) {
      setSaved("");
      return;
    }
    setLoading(true);
    const stored = saved || (await fetchBirthday().catch(() => null));
    setLoading(false);
    if (!stored) {
      setIssue(true);
      return;
    }
    setSaved(stored);
    if (edit) {
      setParts(birthdayParts(stored));
      setEditing(true);
    }
  }
  const left = preferences.birthdayChangesLeft;
  const hasBirthday = left !== undefined;
  const revealLabel = saved ? "Hide birthday" : "View birthday";
  const busy = loading || isSaving;
  function closeEditor() {
    setParts(emptyBirthday);
    setEditing(false);
    setSaved("");
    setIssue(false);
  }
  function saveBirthday() {
    if (date) {
      save(
        { ...preferences, birthdayInput: date, showExplicitContent: false },
        closeEditor
      );
    }
  }
  if (!ready) {
    return null;
  }
  return (
    <SettingsCard className="space-y-4">
      <SettingsCardHeading
        title="Account birthday"
        description="Only you can see your birthday."
        icon={Cake}
      />
      {hasBirthday && !editing ? (
        <div className="well-3d flex flex-wrap items-center gap-3 rounded-xl p-3">
          <div
            className="flex min-w-0 grow items-center gap-2.5 text-sm font-medium"
            aria-live="polite"
          >
            <span className="chip-3d-raised flex size-8 shrink-0 items-center justify-center rounded-lg">
              <LockKeyhole
                aria-hidden="true"
                className="text-muted-foreground size-4"
              />
            </span>
            <span
              className={
                saved
                  ? "text-foreground truncate tabular-nums"
                  : "text-muted-foreground truncate"
              }
            >
              {saved ? formatBirthday(saved) : "Birthday hidden"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="surface"
              size="sm"
              className="h-9 px-3.5 text-xs font-medium"
              disabled={busy}
              onClick={() => reveal()}
              aria-label={revealLabel}
            >
              {saved ? <EyeOff /> : <Eye />}
              {loading ? "Loading…" : revealLabel}
            </Button>
            {left === 0 ? null : (
              <Button
                type="button"
                variant="surface"
                size="sm"
                className="h-9 px-3.5 text-xs font-medium"
                disabled={busy}
                onClick={() => reveal(true)}
              >
                <Pencil />
                Edit
              </Button>
            )}
          </div>
        </div>
      ) : null}
      {issue ? (
        <p role="alert" className="text-destructive text-sm">
          Couldn’t load your birthday. Try again.
        </p>
      ) : null}
      {left !== 0 && (!hasBirthday || editing) ? (
        <div className="space-y-4">
          <div className="grid grid-cols-[1.45fr_0.85fr_1fr] gap-2">
            {birthdayFields.map((field) => (
              <div key={field} className="min-w-0 space-y-1.5">
                <Label htmlFor={`birthday-${field}`} className="capitalize">
                  {field}
                </Label>
                <Select
                  disabled={busy}
                  value={parts[field]}
                  onValueChange={(value) =>
                    setParts((current) => changeBirthday(current, field, value))
                  }
                >
                  <SelectTrigger
                    id={`birthday-${field}`}
                    className="min-h-11 gap-1 px-2 sm:px-3"
                  >
                    <SelectValue placeholder="—">
                      {field === "month" && parts.month ? (
                        <>
                          <span className="sm:hidden">
                            {birthdayLabel(field, parts.month).slice(0, 3)}
                          </span>
                          <span className="hidden sm:inline">
                            {birthdayLabel(field, parts.month)}
                          </span>
                        </>
                      ) : undefined}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {options[field].map((value) => (
                      <SelectItem
                        key={value}
                        value={value}
                        className="pill-3d-hover"
                      >
                        {birthdayLabel(field, value)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-sm font-medium" aria-live="polite">
              {date ? formatBirthday(date) : ""}
            </span>
            {hasBirthday ? (
              <Button
                variant="surface"
                type="button"
                disabled={busy}
                onClick={closeEditor}
              >
                Cancel
              </Button>
            ) : null}
            <Button
              variant="premium"
              type="button"
              disabled={busy || !date || date === saved}
              onClick={saveBirthday}
            >
              <CalendarCheck />
              Save birthday
            </Button>
          </div>
        </div>
      ) : null}
      <p className="text-muted-foreground text-xs">{birthdayHint(left)}</p>
    </SettingsCard>
  );
}
