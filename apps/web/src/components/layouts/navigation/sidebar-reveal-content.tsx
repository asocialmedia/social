"use client";

import {
  SheetDialogContent,
  SheetOverlay,
  SheetPortal,
} from "@asm/ui/shadui/sheet";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

export default function SidebarRevealContent({
  host,
  side,
  className,
  ...props
}: ComponentProps<typeof SheetDialogContent> & {
  host: HTMLDivElement | null;
  side: "left" | "right";
}) {
  if (!host) {
    return null;
  }

  // Portal beside the moving page so the dialog keeps its own focus scope
  // and scroll position. Only the exposed strip of page dismisses the dialog.
  return (
    <SheetPortal container={host}>
      <SheetOverlay
        data-sidebar-dismiss=""
        className={cn(
          "absolute z-20 bg-transparent",
          side === "left"
            ? "left-[var(--sidebar-reveal-width)]"
            : "right-[var(--sidebar-reveal-width)]"
        )}
      />
      <SheetDialogContent
        {...props}
        data-sidebar-drawer={side}
        className={cn(
          "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 absolute inset-y-0 z-0 flex w-[var(--sidebar-reveal-width)] flex-col overflow-hidden pt-[env(safe-area-inset-top)] outline-none data-[state=closed]:duration-300 motion-reduce:animate-none!",
          side === "left"
            ? "left-0 pr-2 pl-[env(safe-area-inset-left)]"
            : "right-0 pr-[env(safe-area-inset-right)] pl-2",
          className
        )}
      />
    </SheetPortal>
  );
}
