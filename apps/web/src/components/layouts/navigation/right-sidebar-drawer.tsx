"use client";
import {
  Sheet,
  SheetClose,
  SheetTitle,
  SheetTrigger,
} from "@asm/ui/shadui/sheet";
import { PanelRight, X } from "lucide-react";
import type { ReactNode } from "react";

import SearchField from "./search-field";
import SidebarRevealContent from "./sidebar-reveal-content";

export function RightSidebarDrawer({
  host,
  title,
  header,
  children,
  open,
  setOpen,
}: {
  host: HTMLDivElement | null;
  title: string;
  header?: ReactNode;
  children: ReactNode;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label={title}
          className="icon-btn-inset flex size-9 items-center justify-center xl:hidden"
        >
          <PanelRight className="size-4" aria-hidden />
        </button>
      </SheetTrigger>
      <SidebarRevealContent
        side="right"
        host={host}
        aria-describedby={undefined}
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <div className="flex shrink-0 items-center gap-2 px-3 py-3">
          {header ?? (
            <SearchField
              placeholder="Search"
              onAfterSearch={() => setOpen(false)}
            />
          )}
          <SheetClose
            aria-label="Close"
            className="icon-btn-3d flex size-10 shrink-0 items-center justify-center"
          >
            <X className="size-4" />
          </SheetClose>
        </div>
        <div className="hide-native-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pt-1 pb-[calc(env(safe-area-inset-bottom)+1rem)] [&>*]:shrink-0">
          {children}
        </div>
      </SidebarRevealContent>
    </Sheet>
  );
}
