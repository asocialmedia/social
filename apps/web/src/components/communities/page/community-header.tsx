"use client";

import type { CommunityData } from "@asm/db";
import { Button } from "@asm/ui/shadui/button";
import { Crown, Flag, Plus } from "lucide-react";
import { motion } from "motion/react";
import type { MotionStyle } from "motion/react";
import Image from "next/image";
import { useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { SafetyDialog } from "@/components/safety-dialog";
import { communityAccentStyle } from "@/lib/communities/accent";
import type { CommunityRoleValue } from "@/lib/communities/client";
import { cn, formatNumber } from "@/lib/utils";
import { useComposerStore } from "@/store/composer-store";

import CommunityAvatar from "../card/community-avatar";
import CommunityJoinRequests from "./community-join-requests";
import JoinButton from "./join-button";
import CommunityNotifyButton from "./notify-button";

interface CommunityHeaderProps {
  avatarRef: (element: HTMLDivElement | null) => void;
  avatarStyle: MotionStyle;
  nameRef: (element: HTMLDivElement | null) => void;
  nameStyle: MotionStyle;
  slugRef: (element: HTMLDivElement | null) => void;
  slugStyle: MotionStyle;
  detailsStyle: MotionStyle;
  community: Pick<
    CommunityData,
    "id" | "slug" | "name" | "avatarUrl" | "bannerUrl" | "accentColor" | "type"
  >;
  canReadContent?: boolean;
  membership: {
    role: CommunityRoleValue;
    status: "ACTIVE" | "PENDING";
  } | null;
  members: number;
  // Whether the viewer follows this community's posts.
  subscribed: boolean;
}

// Community banner + identity row. The banner is masked into the surface so it
// dissolves instead of ending in a hard band; the accent is a single rail on
// the header, matching the post card.
export default function CommunityHeader({
  community,
  avatarRef,
  avatarStyle,
  nameRef,
  nameStyle,
  slugRef,
  slugStyle,
  detailsStyle,
  membership,
  members,
  subscribed,
  canReadContent = true,
}: CommunityHeaderProps) {
  const { user } = useSession();
  const isLoggedIn = Boolean(user);
  const openComposerInCommunity = useComposerStore(
    (state) => state.openComposerInCommunity
  );
  const [reporting, setReporting] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);

  const hasBanner = Boolean(community.bannerUrl) && !bannerFailed;
  const isActiveMember = membership?.status === "ACTIVE";
  const isOwner = membership?.role === "OWNER";

  return (
    <header
      className="relative"
      style={communityAccentStyle(community.accentColor)}
    >
      <div
        className={cn(
          "relative overflow-hidden",
          canReadContent ? "h-36 sm:h-48" : "h-24 sm:h-32"
        )}
      >
        {hasBanner ? (
          <Image
            alt={`${community.name} banner`}
            className="object-cover"
            fill
            onError={() => setBannerFailed(true)}
            sizes="(max-width: 768px) 100vw, 1024px"
            src={community.bannerUrl as string}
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

      <div className="px-4 pb-4">
        {/* Identity elements stay above the navigation background during their
            transform, without a stacking context on the containing row. */}
        <div className="relative -mt-8 flex items-end justify-between gap-3 sm:-mt-10">
          <motion.div
            className="relative z-30 size-16 shrink-0 origin-top-left sm:size-20"
            ref={avatarRef}
            style={avatarStyle}
          >
            <CommunityAvatar
              accentColor={community.accentColor}
              avatarUrl={community.avatarUrl}
              className="size-16 sm:size-20"
              name={community.name}
              priority
              slug={community.slug}
            />
          </motion.div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
          <div className="min-w-0">
            <motion.div
              className="relative z-30 origin-top-left text-xl font-bold sm:text-2xl"
              ref={nameRef}
              style={nameStyle}
            >
              <h1 className="text-foreground truncate">{community.name}</h1>
            </motion.div>
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
              <motion.div
                className="relative z-30 min-w-0 origin-top-left truncate"
                ref={slugRef}
                style={slugStyle}
              >
                a/{community.slug}
              </motion.div>
              {community.type === "PRIVATE" ? (
                <motion.span
                  className="chip-3d shrink-0 px-1.5 text-[10px]"
                  style={detailsStyle}
                >
                  Private
                </motion.span>
              ) : null}
              <motion.span className="shrink-0" style={detailsStyle}>
                · {formatNumber(members)} member{members === 1 ? "" : "s"}
              </motion.span>
            </div>
          </div>

          {/* Action row sits beside the community identity so the right side
              stays balanced for both owners and members, and fades out with
              detailsStyle as the header collapses into the compact bar. */}
          {canReadContent && isLoggedIn ? (
            <motion.div
              className="pointer-events-auto flex flex-wrap items-center justify-end gap-2"
              style={detailsStyle}
            >
              {community.type !== "PUBLIC" &&
              isActiveMember &&
              (isOwner || membership.role === "MODERATOR") ? (
                <CommunityJoinRequests slug={community.slug} />
              ) : null}
              {isOwner ? (
                <span className="chip-3d inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium">
                  <Crown
                    aria-hidden="true"
                    className="size-3.5 text-amber-500"
                  />
                  Owner
                </span>
              ) : (
                <JoinButton
                  className="w-auto"
                  communityId={community.id}
                  initialMembership={membership}
                  isLoggedIn={isLoggedIn}
                  slug={community.slug}
                />
              )}
              {isActiveMember ? (
                <Button
                  className="h-9 gap-1.5 rounded-full px-3.5! py-0! text-xs! font-semibold"
                  onClick={() =>
                    openComposerInCommunity({
                      accentColor: community.accentColor,
                      avatarUrl: community.avatarUrl,
                      id: community.id,
                      name: community.name,
                      slug: community.slug,
                    })
                  }
                  size="sm"
                  variant="premium"
                >
                  <Plus aria-hidden="true" className="size-3.5" />
                  Create post
                </Button>
              ) : null}
              {user && !isOwner ? (
                <>
                  <button
                    aria-label="Report community"
                    className="icon-btn-3d flex size-9 shrink-0 items-center justify-center rounded-full"
                    onClick={() => setReporting(true)}
                    title="Report community"
                    type="button"
                  >
                    <Flag
                      aria-hidden="true"
                      className="text-muted-foreground size-4"
                    />
                  </button>
                  {reporting ? (
                    <SafetyDialog
                      close={() => setReporting(false)}
                      target={{
                        kind: "community",
                        membership: isActiveMember
                          ? {
                              slug: community.slug,
                              onLeave: () => window.location.reload(),
                            }
                          : undefined,
                        id: community.id,
                        label: community.name,
                      }}
                    />
                  ) : null}
                </>
              ) : null}
              <CommunityNotifyButton
                communityId={community.id}
                initialSubscribed={subscribed}
                isLoggedIn={isLoggedIn}
                slug={community.slug}
              />
            </motion.div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
