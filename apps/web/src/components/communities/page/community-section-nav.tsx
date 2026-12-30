"use client";

import { Button } from "@asm/ui/shadui/button";
import { PanelLeft } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { communityAccentStyle } from "@/lib/communities/accent";

import { COMMUNITY_NAVIGATION_ID } from "./community-workspace-navigation";

interface CommunitySectionNavProps {
  compact?: boolean;
  identity?: ReactNode;
  accentColor: string;
  slug: string;
  navigationOpen?: boolean;
  onOpenNavigation?: () => void;
  navigationTriggerRef?: Ref<HTMLButtonElement>;
}

export default function CommunitySectionNav({
  identity,
  compact,
  accentColor,
  slug,
  navigationOpen,
  onOpenNavigation,
  navigationTriggerRef,
}: CommunitySectionNavProps) {
  return (
    <nav
      aria-label={`${slug} community sections`}
      className="community-accent-scope absolute inset-0 flex items-end gap-1 px-3"
      style={communityAccentStyle(accentColor)}
    >
      {onOpenNavigation ? (
        <Button
          aria-label="Open community sidebar"
          aria-controls={COMMUNITY_NAVIGATION_ID}
          aria-expanded={navigationOpen}
          aria-haspopup="dialog"
          className={`icon-btn-inset pointer-events-auto absolute left-3 size-9 rounded-full after:absolute after:-inset-1.5 after:rounded-full xl:hidden ${compact ? "bottom-1.5" : "top-3"}`}
          variant="ghost"
          size="icon"
          onClick={onOpenNavigation}
          ref={navigationTriggerRef}
        >
          <PanelLeft aria-hidden="true" className="size-4" />
        </Button>
      ) : null}
      {identity}
    </nav>
  );
}
