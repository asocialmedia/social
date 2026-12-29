"use client";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@asm/ui/shadui/popover";
import { RotateCcw, Settings2 } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { cn } from "@/lib/utils";

export function FeedSettingsMenu({
  attached = false,
  children,
  trigger,
  title = "Feed tuning",
  open,
  onOpenChange,
  label,
  isCustomized,
  onReset,
}: {
  attached?: boolean;
  children: ReactNode;
  trigger?: ReactElement;
  title?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  label: string;
  isCustomized: boolean;
  onReset: () => void;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <button
            aria-label={label}
            className={cn(
              "icon-btn-3d text-muted-foreground relative flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full",
              "hover:text-foreground focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none active:translate-y-px",
              "transition-colors",
              isCustomized && "text-foreground"
            )}
            suppressHydrationWarning
            type="button"
          >
            <Settings2 className="size-4" />
            {isCustomized ? (
              <span
                aria-hidden
                className="bg-primary absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-[hsl(var(--background-alt))]"
              />
            ) : null}
          </button>
        )}
      </PopoverTrigger>

      <PopoverContent
        align="end"
        aria-label={title}
        className={cn(
          "max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain p-2.5",
          attached
            ? "hide-native-scrollbar z-[100]! w-[var(--radix-popover-trigger-width)] origin-top rounded-t-none!"
            : "w-76 sm:w-84"
        )}
        sideOffset={attached ? 0 : 8}
      >
        {(!attached || isCustomized) && (
          <div className="flex items-center justify-between gap-2 px-1 pb-2">
            {!attached && (
              <h2 className="text-foreground text-sm font-semibold">{title}</h2>
            )}
            {isCustomized ? (
              <button
                className="chip-3d text-muted-foreground hover:text-foreground focus-visible:ring-ring flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-semibold focus-visible:ring-2 focus-visible:outline-none"
                onClick={onReset}
                type="button"
              >
                <RotateCcw className="size-3" />
                Reset
              </button>
            ) : null}
          </div>
        )}
        {children}
      </PopoverContent>
    </Popover>
  );
}
