"use client";

import { TabsContent } from "@asm/ui/shadui/tabs";
import { useState } from "react";
import type { ReactNode } from "react";

export function MessageGifTab({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  // Defer the trending request until the first visit, then preserve the picker
  // and its results until the composer closes the tools.
  const [visited, setVisited] = useState(active);
  if (active && !visited) {
    setVisited(true);
  }
  return (
    <TabsContent
      value="gifs"
      forceMount
      hidden={!active}
      className="h-[min(40dvh,320px)] overflow-y-auto"
    >
      {visited && children}
    </TabsContent>
  );
}
