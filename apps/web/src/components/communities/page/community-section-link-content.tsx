"use client";

import { Skeleton } from "@asm/ui/shadui/skeleton";
import { useLinkStatus } from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export default function CommunitySectionLinkContent({
  children,
}: {
  children: ReactNode;
}) {
  const { pending } = useLinkStatus();
  return (
    <>
      <span
        className={cn(
          "flex min-w-0 items-center gap-1.5",
          pending && "opacity-0"
        )}
      >
        {children}
      </span>
      {pending ? (
        <Skeleton
          aria-busy="true"
          className="pointer-events-none absolute inset-0 m-auto h-4 w-3/5 max-w-16"
          data-section-pending=""
        />
      ) : null}
    </>
  );
}
