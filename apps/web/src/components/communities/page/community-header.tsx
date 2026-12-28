"use client";

import type { CommunityData } from "@asm/db";
import { Button } from "@asm/ui/shadui/button";
import { Settings, Flag, Plus } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { SafetyDialog } from "@/components/safety-dialog";
import type { CommunityRoleValue } from "@/lib/communities/client";
import { formatNumber } from "@/lib/utils";
import { useComposerStore } from "@/store/composer-store";

import { CommunityHero } from "./community-hero";
import type { CommunityHeaderMotion } from "./community-hero";
import CommunityJoinRequests from "./community-join-requests";
import JoinButton from "./join-button";
import CommunityNotifyButton from "./notify-button";

interface CommunityHeaderProps extends CommunityHeaderMotion {
  community: Pick<
    CommunityData,
    | "id"
    | "slug"
    | "rules"
    | "inviteOnly"
    | "name"
    | "avatarUrl"
    | "bannerUrl"
    | "accentColor"
    | "type"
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

export default function CommunityHeader({
  community,
  detailsStyle,
  membership,
  members,
  subscribed,
  canReadContent = true,
  ...identity
}: CommunityHeaderProps) {
  const { user } = useSession();
  const isLoggedIn = Boolean(user);
  const openComposerInCommunity = useComposerStore(
    (state) => state.openComposerInCommunity
  );
  const [reporting, setReporting] = useState(false);
  const isActiveMember = membership?.status === "ACTIVE";
  const isOwner = membership?.role === "OWNER";

  return (
    <CommunityHero
      {...identity}
      name={community.name}
      handle={`a/${community.slug}`}
      avatarSeed={community.slug}
      accentColor={community.accentColor}
      avatarUrl={community.avatarUrl}
      bannerUrl={community.bannerUrl}
      fullHeight={canReadContent}
      details={
        <>
          {community.type === "PRIVATE" ? (
            <motion.span
              className="chip-3d-raised inline-flex shrink-0 items-center rounded-full! px-2 py-0.5 text-[10px] leading-3.5 font-medium"
              style={detailsStyle}
            >
              {community.inviteOnly ? "Invite only" : "Private"}
            </motion.span>
          ) : null}
          <motion.span className="shrink-0" style={detailsStyle}>
            · {formatNumber(members)} member{members === 1 ? "" : "s"}
          </motion.span>
        </>
      }
      actions={
        canReadContent && isLoggedIn ? (
          <motion.div
            className="pointer-events-auto flex flex-wrap items-center justify-end gap-2"
            style={detailsStyle}
          >
            {community.type !== "PUBLIC" &&
            isActiveMember &&
            (isOwner || membership.role === "MODERATOR") ? (
              <CommunityJoinRequests slug={community.slug} />
            ) : null}
            {isActiveMember && (isOwner || membership.role === "MODERATOR") ? (
              <Button asChild variant="premium-neutral" className="size-9 p-0!">
                <Link
                  href={`/a/${community.slug}/settings`}
                  title="Community settings"
                  aria-label="Community settings"
                >
                  <Settings className="size-4" />
                  <span className="sr-only">
                    {isOwner ? "Owner" : "Moderator"}
                  </span>
                </Link>
              </Button>
            ) : null}
            {!isOwner && (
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
        ) : null
      }
    />
  );
}
