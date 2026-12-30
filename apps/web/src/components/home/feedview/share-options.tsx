"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useRef } from "react";

export function ShareOptions({ children }: { children: ReactNode }) {
  const rail = useRef<HTMLDivElement>(null);
  const move = (by: number) => rail.current?.scrollBy({ left: by });
  return (
    <section aria-label="Share via" className="grid min-w-0 gap-1">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground mr-auto text-xs font-medium">
          Share via
        </span>
        <button
          type="button"
          className="icon-btn-3d grid size-8 place-items-center"
          aria-label="Previous destinations"
          onClick={() => move(-152)}
        >
          <ChevronLeft size={15} />
        </button>
        <button
          type="button"
          className="icon-btn-3d grid size-8 place-items-center"
          aria-label="Next destinations"
          onClick={() => move(152)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
      <div
        ref={rail}
        className="hide-native-scrollbar flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain px-1 py-1.5 motion-safe:scroll-smooth"
      >
        {children}
      </div>
    </section>
  );
}
