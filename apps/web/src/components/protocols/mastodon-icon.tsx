"use client";
import { mastodonMark, mastodonWhiteMark } from "@asm/protocols/contracts";
import {
  Tooltip,
  TooltipProvider,
  TooltipTrigger,
  TooltipContent,
} from "@asm/ui/shadui/tooltip";
import { useId } from "react";

import { BlueskyIcon } from "./bluesky-icon";

export function MastodonIcon({
  monochrome = false,
  reversed = false,
}: { monochrome?: boolean; reversed?: boolean } = {}) {
  const id = useId();
  if (reversed || monochrome) {
    return (
      <svg className="inline size-4 shrink-0" viewBox="0 0 74 79" aria-hidden>
        <path d={mastodonWhiteMark} fill={reversed ? "#fff" : "currentColor"} />
      </svg>
    );
  }
  return (
    <svg
      role="img"
      aria-label="Mastodon"
      viewBox="0 0 75 79"
      className="inline size-4 shrink-0"
      fill="none"
    >
      <defs>
        <linearGradient
          id={id}
          x1="37.0692"
          y1="0"
          x2="37.0692"
          y2="79"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#6364FF" />
          <stop offset="1" stopColor="#563ACC" />
        </linearGradient>
      </defs>
      <path d={mastodonMark[0]} fill={`url(#${id})`} />
      <path d={mastodonMark[1]} fill="#fff" />
    </svg>
  );
}

function MastodonSourceTooltip() {
  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Mastodon"
            className="inline-flex shrink-0 items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
            onClick={(event) => event.stopPropagation()}
          >
            <MastodonIcon />
          </button>
        </TooltipTrigger>
        <TooltipContent
          className="mastodon-3d-surface w-60 border-0 p-3.5 text-white"
          sideOffset={6}
        >
          <div className="flex items-center gap-2">
            <MastodonIcon reversed />
            <span className="text-sm font-semibold">Mastodon</span>
            <span className="ml-auto text-[10px] font-semibold tracking-[0.08em] text-white/85">
              ACTIVITYPUB
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-white">
            This account lives on an independent Mastodon server. Your follows,
            bookmarks and Eddies stay on asocialmedia.
          </p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
export function ExternalSourceIcon({
  tooltip = true,
  source,
  reversed = false,
}: {
  reversed?: boolean;
  tooltip?: boolean;
  source?: "bluesky" | "mastodon" | "asm";
}) {
  if (source === "mastodon" && tooltip && !reversed) {
    return <MastodonSourceTooltip />;
  }
  if (source === "mastodon") {
    return <MastodonIcon reversed={reversed} />;
  }
  return reversed ? (
    <BlueskyIcon tooltip={false} className="text-white" />
  ) : (
    <BlueskyIcon tooltip={tooltip} />
  );
}
