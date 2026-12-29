"use client";

import type { CommunityCreationQuota } from "@asm/db";
import { Button } from "@asm/ui/shadui/button";

import CommunityCreationGate from "@/components/communities/create/community-creation-gate";
import { cn } from "@/lib/utils";

// A filled plus, not Lucide's stroke-only `Plus`: the glyph is drawn as real
// geometry so a solid fill actually renders.
function FilledPlus() {
  return (
    <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
      <rect height="18" rx="3" width="6" x="9" y="3" />
      <rect height="6" rx="3" width="18" x="3" y="9" />
    </svg>
  );
}

// Accounts below the creation threshold get an explanation in place of the action.
export function CommunityCreateButton({
  className,
  onCreate,
  quota,
}: {
  className?: string;
  onCreate: () => void;
  quota: CommunityCreationQuota | undefined;
}) {
  if (quota && !quota.canCreate) {
    return <CommunityCreationGate quota={quota} />;
  }

  return (
    <Button
      className={cn("h-10 w-full rounded-lg text-[15px]", className)}
      onClick={onCreate}
      type="button"
      variant="premium"
    >
      <FilledPlus />
      Create community
    </Button>
  );
}
