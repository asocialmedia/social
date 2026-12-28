"use client";

import { lemmyMarkdown, lemmyPath } from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";

import { formatNumber } from "@/lib/utils";

import { CommunityCardFrame, CommunityCardStat } from "../card/community-card";
import { LemmyBadge } from "./badge";

export function lemmyImage(path: string | null) {
  return path?.startsWith("/api/media/lemmy?") ? path : null;
}

export function LemmyCommunityCard({
  community,
}: {
  community: LemmyCommunity;
}) {
  return (
    <CommunityCardFrame
      accentColor="ember"
      avatarUrl={community.nsfw ? null : lemmyImage(community.icon)}
      bannerUrl={community.nsfw ? null : lemmyImage(community.banner)}
      badge={<LemmyBadge />}
      description={
        community.nsfw
          ? "Open this community to review its 18+ notice."
          : lemmyMarkdown(community.description.slice(0, 500))
              .map((span) => span.text)
              .join("")
      }
      handle={community.handle}
      href={lemmyPath("community", community.ref)}
      mature={community.nsfw}
      name={community.title}
      prefetch={false}
      slug={community.id}
    >
      <CommunityCardStat label="Subscribers" value={community.subscribers} />
      <CommunityCardStat label="Posts" value={community.posts} />
      <span className="ml-auto text-xs whitespace-nowrap tabular-nums">
        {formatNumber(community.activeMonthly)} active/month
      </span>
    </CommunityCardFrame>
  );
}

export function CommunityNotice({
  children,
  retry,
}: {
  children: React.ReactNode;
  retry?: () => void;
}) {
  return (
    <output className="text-muted-foreground flex flex-wrap items-center gap-3 py-3 text-sm">
      {children}
      {retry ? (
        <Button
          type="button"
          variant="premium-neutral"
          size="sm"
          onClick={retry}
        >
          Retry
        </Button>
      ) : null}
    </output>
  );
}
