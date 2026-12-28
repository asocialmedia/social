"use client";

import { Skeleton } from "@asm/ui/shadui/skeleton";
import { useLinkStatus } from "next/link";
import type { ReactNode } from "react";

import { cn, isRouteActive } from "@/lib/utils";

import Spinner3D from "./spinner-3d";

// Preserve the current icon on reselect and on instant, prefetched navigations.
export function LinkStatusHint({
  active = false,
  children = null,
  className,
  href,
}: {
  active?: boolean;
  children?: ReactNode;
  className?: string;
  href: string;
}) {
  const { pending } = useLinkStatus();
  if (!pending || active) {
    return children;
  }
  const size = cn("inline-block size-3.5 shrink-0", className);
  if (isRouteActive(href, "/communities") || isRouteActive(href, "/a")) {
    return <Skeleton aria-busy="true" aria-label="Loading" className={size} />;
  }
  return <Spinner3D className={size} />;
}
