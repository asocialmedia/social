"use client";

import asmLogo from "@assets/asm.png";
import { Check } from "lucide-react";
import Image from "next/image";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export const ORANGE_FILL =
  "orange-3d-surface bg-linear-to-b from-[#ff9500] to-[#e65500] text-white";

export interface SourceOption<Value extends string> {
  value: Value;
  label: string;
  description: string;
  mark: ReactNode;
  selectedMark?: ReactNode;
  fill?: string;
  idleTone?: string;
  whiteOnFill?: boolean;
}

export const AsmMark = () => (
  <Image alt="" className="h-4 w-auto" src={asmLogo} />
);

export const AllNetworksMark = () => (
  <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 16 16">
    <circle cx="6.3" cy="8" r="4.3" stroke="currentColor" strokeWidth="1.5" />
    <circle
      cx="9.7"
      cy="8"
      opacity="0.5"
      r="4.3"
      stroke="currentColor"
      strokeWidth="1.5"
    />
  </svg>
);

export function SourceOptions<Value extends string>({
  options,
  activeSource,
  onChange,
}: {
  options: readonly SourceOption<Value>[];
  activeSource: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {options.map((opt) => {
        const isSelected = activeSource === opt.value;
        const { fill } = opt;
        let rowSkin = "text-foreground group sidebar-row-hover";
        if (isSelected) {
          // The neutral "All networks" selection sits a step above the panel
          // (bg-card) so it still reads as chosen on the dark theme, where a
          // plain surface-3d fill matches the panel exactly.
          rowSkin = fill ?? "surface-3d bg-card text-foreground";
        }

        return (
          <button
            key={opt.value}
            aria-pressed={isSelected}
            className={cn(
              "focus-visible:ring-ring flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left focus-visible:ring-2 focus-visible:outline-none",
              "active:translate-y-px",
              rowSkin
            )}
            onClick={() => onChange(opt.value)}
            type="button"
          >
            <span
              className={cn(
                "flex size-5 shrink-0 items-center justify-center",
                isSelected
                  ? ""
                  : cn(
                      // Brand marks keep their own colour on hover, the same
                      // way the trending rows do; neutral glyphs inherit.
                      opt.idleTone ??
                        "text-muted-foreground transition-colors group-hover:text-inherit"
                    ),
                isSelected && fill && opt.whiteOnFill
                  ? "brightness-0 invert"
                  : ""
              )}
            >
              {isSelected ? (opt.selectedMark ?? opt.mark) : opt.mark}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block truncate text-[13px] leading-tight font-semibold",
                  isSelected ? "" : "transition-colors group-hover:text-inherit"
                )}
              >
                {opt.label}
              </span>
              <span
                className={cn(
                  "text-muted-foreground block truncate text-[11px] leading-tight",
                  isSelected && fill
                    ? "text-white/80"
                    : "transition-colors group-hover:text-inherit"
                )}
              >
                {opt.description}
              </span>
            </span>
            {isSelected ? (
              <Check aria-hidden className="size-4 shrink-0" strokeWidth={3} />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
