"use client";

import type { CommunityCreationQuota } from "@asm/db";
import { communityCreationProgress } from "@asm/ui/lib/community-creation-progress";
import { Flame } from "lucide-react";
import { useId } from "react";

export default function CommunityCreationGate({
  quota,
}: {
  quota: CommunityCreationQuota;
}) {
  const { arc, title, detail, remaining, allowance } =
    communityCreationProgress(quota);
  const gradientId = useId();

  return (
    <div className="surface-3d w-full rounded-2xl! p-3">
      <div className="flex items-center gap-3">
        <div
          aria-hidden="true"
          className="well-3d relative grid size-16 shrink-0 place-items-center rounded-full!"
        >
          <svg
            viewBox="0 0 64 64"
            className="absolute inset-0 size-full"
            fill="none"
          >
            <defs>
              <linearGradient id={gradientId} x1="0" x2="1" y1="0" y2="0">
                <stop stopColor="#ffba47" />
                <stop offset="1" stopColor="#f56a14" />
              </linearGradient>
            </defs>
            <circle
              cx="32"
              cy="32"
              r="26"
              stroke="currentColor"
              strokeOpacity=".1"
              strokeWidth="7"
            />
            {arc[0] > 0 && (
              <circle
                cx="32"
                cy="32"
                r="26"
                stroke={`url(#${gradientId})`}
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={arc.join(" ")}
                transform="rotate(-90 32 32)"
              />
            )}
          </svg>
          <span className="disc-3d size-[38px] rounded-full" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <p className="text-foreground text-sm font-medium">{title}</p>
          <p className="text-muted-foreground text-[13px] tabular-nums">
            {detail}
          </p>
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs tabular-nums">
            {remaining && (
              <span className="text-foreground">{remaining} to go</span>
            )}
            <span className="inline-flex items-center gap-1">
              <Flame
                aria-hidden
                className="size-3.5 text-orange-500"
                fill="currentColor"
              />
              {quota.aura.toLocaleString("en-US")} aura
            </span>
          </p>
        </div>
      </div>
      {allowance && (
        <p className="text-muted-foreground mt-2 text-xs">{allowance}</p>
      )}
    </div>
  );
}
