"use client";

import { lemmyPath } from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";
import Link from "next/link";

import CommunityAvatar from "@/components/communities/card/community-avatar";
import SearchField from "@/components/layouts/navigation/search-field";
import RowBannerWash from "@/components/layouts/shell/row-banner-wash";
import SidebarFooterLinks from "@/components/layouts/shell/sidebar-footer-links";
import { formatNumber } from "@/lib/utils";

import { LemmyBadge } from "./badge";
import { lemmyImage } from "./community";
import { LemmyMarkdown, SourceLink } from "./content";

function About({
  community,
  compact = false,
}: {
  community: LemmyCommunity;
  compact?: boolean;
}) {
  const stats = [
    ["Subscribers", community.subscribers],
    ["Posts", community.posts],
    ["Active this month", community.activeMonthly],
  ] as const;
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {stats.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground text-[11px]">{label}</dt>
            <dd className="text-foreground mt-0.5 text-lg leading-none font-semibold tabular-nums">
              {formatNumber(value)}
            </dd>
          </div>
        ))}
      </dl>
      <SourceLink href={community.id} />
      {community.description ? (
        <div className="border-border/60 space-y-2 border-t pt-3">
          {compact ? null : (
            <h3 className="text-sm font-semibold">About &amp; rules</h3>
          )}
          <LemmyMarkdown
            text={community.description}
            className="text-muted-foreground text-sm sm:text-sm"
          />
        </div>
      ) : null}
    </div>
  );
}

export function LemmyAboutDisclosure({
  community,
}: {
  community: LemmyCommunity;
}) {
  return (
    <details className="border-border/60 border-b px-4 text-sm xl:hidden">
      <summary className="text-muted-foreground hover:text-foreground cursor-pointer py-3 font-medium">
        About &amp; rules
      </summary>
      <div className="pb-4">
        <About compact community={community} />
      </div>
    </details>
  );
}

export function LemmySidebar({ community }: { community: LemmyCommunity }) {
  return (
    <aside className="bg-background border-border/60 sticky top-0 z-30 hidden h-screen w-72 shrink-0 flex-col overflow-visible border-l px-2.5 pt-2.5 pb-6 xl:flex">
      <div className="shrink-0 pb-4">
        <SearchField />
      </div>
      <div className="hide-native-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto">
        <section className="sidebar-subcard relative rounded-2xl">
          <RowBannerWash
            bannerUrl={lemmyImage(community.banner)}
            className="h-28 rounded-t-2xl"
          />
          <div className="relative space-y-4 p-4">
            <Link
              className="flex items-start gap-3"
              href={lemmyPath("community", community.ref)}
              prefetch={false}
            >
              <CommunityAvatar
                accentColor="ember"
                avatarUrl={lemmyImage(community.icon)}
                className="size-11 shrink-0"
                name={community.title}
                slug={community.id}
              />
              <div className="min-w-0 flex-1 pt-0.5">
                <h2 className="text-foreground truncate text-sm font-semibold hover:underline">
                  {community.title}
                </h2>
                <p className="text-muted-foreground truncate text-xs">
                  {community.handle}
                </p>
              </div>
            </Link>
            <LemmyBadge mature={community.nsfw} />
            <About community={community} />
          </div>
        </section>
        <SidebarFooterLinks />
      </div>
    </aside>
  );
}
