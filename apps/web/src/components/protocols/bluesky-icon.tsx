"use client";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@asm/ui/shadui/tooltip";

import { cn } from "@/lib/utils";

export function BlueskyIcon({
  className,
  tooltip = true,
}: {
  className?: string;
  tooltip?: boolean;
}) {
  const icon = <BlueskyMark className={className} />;
  if (!tooltip) {
    return icon;
  }
  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            aria-label="From Bluesky, on the AT Protocol"
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- this tooltip contains an inline SVG mark rather than a raster image.
            role="img"
            className="inline-flex shrink-0 items-center"
          >
            {icon}
          </span>
        </TooltipTrigger>
        <TooltipContent
          // A card rather than a line of text: this is an explanation of where
          // the content comes from, so it gets the Bluesky surface the app
          // already uses for that brand, and enough room to say something.
          // `border-0` drops the primitive's hairline, which would double up
          // with the surface's own ring.
          className="bluesky-3d-surface w-60 border-0 p-3.5"
          sideOffset={6}
        >
          <div className="flex items-center gap-2">
            <BlueskyMark className="size-4 text-white" />
            <span className="text-sm font-semibold">Bluesky</span>
            <span className="ml-auto text-[10px] font-semibold tracking-[0.08em] text-white/60">
              AT PROTOCOL
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-white/85">
            This account and its posts live on a decentralised network of
            independent servers, not on ours.
          </p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function BlueskyMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={cn("size-4 shrink-0 text-sky-500", className)}
      fill="currentColor"
      viewBox="0 0 600 530"
    >
      <path d="M135.72 44.03C202.216 93.951 273.74 195.17 300 249.49c26.262-54.316 97.782-155.54 164.28-205.46C512.26 8.009 590-19.862 590 68.825c0 17.712-10.155 148.79-16.111 170.07-20.703 73.984-96.144 92.854-163.25 81.433 117.3 19.964 147.14 86.092 82.697 152.22-122.39 125.59-175.91-31.511-189.63-71.766-2.514-7.3797-3.6904-10.832-3.7077-7.8964-0.0174-2.9357-1.1937 0.51669-3.7077 7.8964-13.714 40.255-67.233 197.36-189.63 71.766-64.444-66.128-34.605-132.26 82.697-152.22-67.108 11.421-142.55-7.4491-163.25-81.433C20.15 217.613 9.997 86.535 9.997 68.825c0-88.687 77.742-60.816 125.72-24.795z" />
    </svg>
  );
}
