"use client";

import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogTrigger,
  DialogTitle,
  DialogContent,
  DialogDescription,
  DialogClose,
  DialogFooter,
} from "@asm/ui/shadui/dialog";
import { Input } from "@asm/ui/shadui/input";
import { Brain, Check, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import {
  SettingsCard,
  SettingsCardHeading,
} from "@/components/settings/settings-section-card";

import type { NetworkPanelProps } from "./panel-props";

export default function ProfilesPanel({
  isSaving,
  preferences,
  profile,
  save,
}: NetworkPanelProps) {
  const [profileName, setProfileName] = useState("");
  return (
    <SettingsCard className="space-y-4" id="settings-network-profiles">
      <SettingsCardHeading
        description="Different sides of you, with their own interests and recent activity."
        icon={Brain}
        title="Recommendation profiles"
      />
      <div
        aria-label="Recommendation profiles"
        className="flex flex-wrap gap-2"
      >
        {preferences.profiles.map((entry) => (
          <Button
            aria-pressed={entry.id === profile.id}
            key={entry.id}
            onClick={() => {
              if (entry.id !== profile.id) {
                save({ ...preferences, activeProfileId: entry.id });
              }
            }}
            size="sm"
            className="h-auto min-h-10 max-w-full rounded-full! px-4 text-sm! font-semibold! wrap-anywhere whitespace-normal"
            variant={entry.id === profile.id ? "premium" : "surface"}
          >
            {entry.id === profile.id ? <Check className="size-3.5" /> : null}
            {entry.name}
          </Button>
        ))}
      </div>
      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-semibold wrap-anywhere">
          Related topics for {profile.name}
        </legend>
        <div className="flex flex-wrap gap-2">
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
              <Button
                type="button"
                key={value}
                aria-pressed={selected}
                disabled={isSaving}
                variant={selected ? "premium" : "surface"}
                size="sm"
                onClick={choose}
              >
                {label}
              </Button>
            );
          })}
        </div>
        <p className="text-muted-foreground text-xs">
          Focused skips related suggestions. Adaptive learns from your activity.
          Broader makes more room for related posts.
        </p>
      </fieldset>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (
            isSaving ||
            !profileName.trim() ||
            preferences.profiles.length >= 8
          ) {
            return;
          }
          const created = {
            id: crypto.randomUUID(),
            interests: [],
            name: profileName.trim(),
          };
          save({
            ...preferences,
            activeProfileId: created.id,
            profiles: [...preferences.profiles, created],
          });
          setProfileName("");
        }}
      >
        <Input
          aria-label="New recommendation profile name"
          maxLength={40}
          onChange={(event) => setProfileName(event.target.value)}
          placeholder="New profile name"
          value={profileName}
        />
        <Button
          disabled={
            isSaving || !profileName.trim() || preferences.profiles.length >= 8
          }
          type="submit"
          variant="premium"
        >
          <Plus className="size-4" />
          Create
        </Button>
      </form>
      {preferences.profiles.length > 1 ? (
        <Dialog key={profile.id}>
          <DialogTrigger asChild>
            <button
              disabled={isSaving}
              type="button"
              className="btn-3d-danger-clean flex min-h-10 max-w-full items-center gap-2 rounded-full px-4 text-sm font-semibold disabled:opacity-50"
            >
              <Trash2 className="size-4 shrink-0" />
              <span className="truncate">Delete {profile.name}</span>
            </button>
          </DialogTrigger>
          <DialogContent className="max-w-sm">
            <DialogTitle className="pr-10 wrap-anywhere">
              Delete {profile.name}?
            </DialogTitle>
            <DialogDescription>
              Its chosen interests and learned activity will be removed. Your
              other profiles will stay.
            </DialogDescription>
            <DialogFooter className="gap-2">
              <DialogClose asChild>
                <Button variant="surface">Cancel</Button>
              </DialogClose>
              <DialogClose asChild>
                <button
                  type="button"
                  disabled={isSaving}
                  className="btn-3d-danger-clean min-h-10 rounded-full px-4 text-sm font-medium"
                  onClick={() => {
                    const profiles = preferences.profiles.filter(
                      (entry) => entry.id !== profile.id
                    );
                    save({
                      ...preferences,
                      activeProfileId: profiles[0]?.id ?? "default",
                      profiles,
                    });
                  }}
                >
                  Delete profile
                </button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      <p className="text-muted-foreground text-xs">
        Chosen interests stay. Recent activity fades over 30 days. Switch
        profiles from Home’s feed settings.
      </p>
    </SettingsCard>
  );
}
