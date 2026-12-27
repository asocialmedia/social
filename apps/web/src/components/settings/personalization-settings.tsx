"use client";

import { Label } from "@asm/ui/shadui/label";
import { RadioGroup, RadioGroupItem } from "@asm/ui/shadui/radio-group";
import { Monitor, Moon, Palette, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";

import SettingsFooterArt from "./settings-footer-art";
import {
  SettingsCard,
  SettingsCardHeading,
  SettingsSectionHeader,
} from "./settings-section-card";

const OPTIONS = [
  {
    description: "Bright surfaces with soft shadows.",
    icon: Sun,
    iconClassName: "action-tile-icon-amber",
    label: "Light",
    value: "light",
  },
  {
    description: "Dim surfaces for a darker appearance.",
    icon: Moon,
    iconClassName: "action-tile-icon-sky",
    label: "Dark",
    value: "dark",
  },
  {
    description: "Follow your device's light or dark appearance.",
    icon: Monitor,
    iconClassName: "action-tile-icon-emerald",
    label: "System",
    value: "system",
  },
] as const;
const subscribe = () => () => {
  // Empty subscribe: mounted state only flips once during client hydration.
};

export default function PersonalizationSettings() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );
  return (
    <div className="flex flex-1 flex-col gap-6 px-4 pt-6 sm:px-6">
      <SettingsSectionHeader
        icon={Palette}
        title="Personalization"
        description="Make asocialmedia feel like yours"
      />
      <SettingsCard id="settings-appearance" className="space-y-5">
        <SettingsCardHeading
          icon={Palette}
          title="Appearance"
          description="Saved in this browser. Changes apply across the app."
        />
        <RadioGroup
          aria-label="Appearance"
          value={mounted ? theme : ""}
          onValueChange={setTheme}
          className="grid gap-3 sm:grid-cols-3"
        >
          {OPTIONS.map((option) => {
            const Icon = option.icon;
            return (
              <Label
                key={option.value}
                htmlFor={`appearance-${option.value}`}
                className="settings-choice surface-3d flex h-full cursor-pointer flex-col gap-3 rounded-xl! p-4"
                data-selected={mounted && theme === option.value}
              >
                <span className="flex w-full items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      className={cn(
                        "flex size-10 shrink-0 items-center justify-center rounded-xl",
                        option.iconClassName
                      )}
                    >
                      <Icon aria-hidden="true" className="size-5" />
                    </span>
                    <span className="truncate text-sm font-semibold">
                      {option.label}
                    </span>
                  </span>
                  <RadioGroupItem
                    aria-label={option.label}
                    id={`appearance-${option.value}`}
                    value={option.value}
                    className="shrink-0"
                  />
                </span>
                <span className="text-muted-foreground block text-xs leading-relaxed font-normal">
                  {option.description}
                </span>
              </Label>
            );
          })}
        </RadioGroup>
      </SettingsCard>
      <SettingsFooterArt
        className="-mx-4 mt-auto sm:-mx-6"
        tab="personalization"
      />
    </div>
  );
}
