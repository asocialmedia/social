"use client";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@asm/ui/shadui/tooltip";
import { Rss } from "lucide-react";
import Link from "next/link";

export function RssIndicator({
  publisher,
  href,
}: {
  publisher: string;
  href: string;
}) {
  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            href={href}
            prefetch={false}
            aria-label={`RSS feed from ${publisher} on World`}
            className="inline-flex shrink-0 items-center text-orange-500"
          >
            <Rss aria-hidden="true" className="size-4" strokeWidth={2.5} />
          </Link>
        </TooltipTrigger>
        <TooltipContent
          className="orange-3d-surface w-60 border-0 bg-linear-to-b from-[#c84c08] to-[#a63800] p-3.5 text-white"
          sideOffset={6}
        >
          <div className="flex items-center gap-2">
            <Rss aria-hidden="true" className="size-4" strokeWidth={2.5} />
            <span className="text-sm font-semibold">World</span>
            <span className="ml-auto text-[10px] font-semibold tracking-[0.08em]">
              RSS
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed">
            This story comes from the RSS feed of {publisher}. Open World to see
            more from this publisher.
          </p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
