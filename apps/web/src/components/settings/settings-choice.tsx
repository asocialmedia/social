import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import {
  ORANGE_GRADIENT_CLASS,
  SETTINGS_SUBCARD_CLASS,
} from "./settings-section-card";

export function SettingsChoice({
  name,
  icon: Icon,
  label,
  detail,
  selected,
  disabled,
  onSelect,
}: {
  name: string;
  icon: LucideIcon;
  label: string;
  detail?: string;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <label
      data-selected={selected}
      className={cn(
        SETTINGS_SUBCARD_CLASS,
        "settings-choice flex min-h-13 items-center gap-3 px-3 py-2.5 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-orange-500",
        disabled && "cursor-default"
      )}
    >
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg!",
          selected ? ORANGE_GRADIENT_CLASS : "chip-3d text-muted-foreground"
        )}
      >
        <Icon aria-hidden className="size-4" />
      </span>
      <span className="min-w-0 flex-1 text-sm font-semibold">
        {label}
        {detail && (
          <span className="text-muted-foreground mt-0.5 block text-xs leading-5 font-normal">
            {detail}
          </span>
        )}
      </span>
      <input
        type="radio"
        className="premium-radio shrink-0"
        name={name}
        disabled={disabled}
        checked={selected}
        data-state={selected ? "checked" : "unchecked"}
        onChange={onSelect}
      />
    </label>
  );
}
