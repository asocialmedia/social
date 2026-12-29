"use client";

import { useCommunityImage } from "@asm/ui/hooks/use-community-image";
import { motion } from "motion/react";
import type { MotionStyle } from "motion/react";
import Image from "next/image";
import type { ReactNode } from "react";

import { communityAccentStyle } from "@/lib/communities/accent";
import { cn } from "@/lib/utils";

import CommunityAvatar from "../card/community-avatar";

export interface CommunityHeaderMotion {
  avatarRef: (element: HTMLDivElement | null) => void;
  avatarStyle: MotionStyle;
  nameRef: (element: HTMLDivElement | null) => void;
  nameStyle: MotionStyle;
  slugRef: (element: HTMLDivElement | null) => void;
  slugStyle: MotionStyle;
  detailsStyle: MotionStyle;
}
interface CommunityHeroProps extends Omit<
  CommunityHeaderMotion,
  "detailsStyle"
> {
  name: string;
  handle: string;
  avatarSeed?: string;
  accentColor: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
  fullHeight?: boolean;
  details: ReactNode;
  actions?: ReactNode;
}

export function CommunityHero({
  avatarRef,
  avatarStyle,
  nameRef,
  nameStyle,
  slugRef,
  slugStyle,
  name,
  handle,
  avatarSeed = handle,
  accentColor,
  avatarUrl,
  bannerUrl,
  fullHeight = true,
  details,
  actions,
}: CommunityHeroProps) {
  const banner = useCommunityImage(bannerUrl);

  return (
    <header className="relative" style={communityAccentStyle(accentColor)}>
      <div
        className={cn(
          "relative overflow-hidden",
          !bannerUrl && "max-sm:h-[104px]",
          fullHeight ? "h-36 sm:h-48" : "h-24 sm:h-32"
        )}
      >
        {bannerUrl && !banner.failed ? (
          <Image
            alt={`${name} banner`}
            className="object-cover"
            fill
            onError={banner.handleError}
            sizes="(max-width: 768px) 100vw, 1024px"
            src={bannerUrl}
            unoptimized
          />
        ) : (
          // No upload yet: a tonal wash off the community accent, so the header
          // still carries the community's identity instead of a flat gray band.
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(135deg, color-mix(in srgb, var(--community-accent) 22%, hsl(var(--muted))), hsl(var(--muted)))",
            }}
          />
        )}
        {/* Fade the banner into the page surface so the image never ends in a
            hard horizontal band where the content column begins. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-b from-transparent to-[hsl(var(--background-alt))]"
        />
      </div>

      <div className="px-4 pb-4 max-xl:grid max-xl:grid-cols-[auto_minmax(0,1fr)] max-xl:items-end max-xl:gap-x-3 max-xl:gap-y-4">
        {/* Identity elements stay above the navigation background during their
            transform, without a stacking context on the containing row. */}
        <div className="relative -mt-6 flex items-end justify-between gap-3 xl:-mt-10">
          <motion.div
            className="relative z-30 size-[76px] shrink-0 origin-top-left rounded-2xl max-xl:ring-[3px] max-xl:ring-[hsl(var(--background-alt))] xl:size-20"
            ref={avatarRef}
            style={avatarStyle}
          >
            <CommunityAvatar
              accentColor={accentColor}
              avatarUrl={avatarUrl}
              className="size-[76px] rounded-2xl! xl:size-20"
              name={name}
              priority
              slug={avatarSeed}
            />
          </motion.div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 max-xl:contents">
          <div className="min-w-0">
            <motion.div
              className="relative z-30 origin-top-left text-[22px] leading-6 font-bold xl:text-2xl xl:leading-normal"
              ref={nameRef}
              style={nameStyle}
            >
              <h1 className="text-foreground truncate">{name}</h1>
            </motion.div>
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm max-xl:mt-1 max-xl:text-[13px]">
              <motion.div
                className="relative z-30 min-w-0 origin-top-left truncate"
                ref={slugRef}
                style={slugStyle}
              >
                {handle}
              </motion.div>
              {details}
            </div>
          </div>

          {actions}
        </div>
      </div>
    </header>
  );
}
