"use client";

import type { CommunityData, CommunityStats } from "@asm/db";

import SearchField from "@/components/layouts/navigation/search-field";
import SidebarFooterLinks from "@/components/layouts/shell/sidebar-footer-links";
import type { CommunityRoleValue } from "@/lib/communities/client";

import CommunityAboutCard from "./community-about-card";
import { CommunityPeople } from "./community-people";
import { CommunityRules } from "./community-rules";

interface CommunitySidebarProps {
  community: CommunityData;
  membership: {
    role: CommunityRoleValue;
    status: "ACTIVE" | "PENDING";
  } | null;
  stats: CommunityStats;
}

export function CommunitySidebarCards({
  community,
  membership,
  stats,
}: CommunitySidebarProps) {
  const canModerate =
    membership?.status === "ACTIVE" &&
    (membership.role === "OWNER" || membership.role === "MODERATOR");

  return (
    <>
      <CommunityAboutCard community={community} stats={stats} />

      <CommunityRules rules={community.rules} />
      <CommunityPeople
        canModerate={canModerate}
        communityId={community.id}
        slug={community.slug}
      />
    </>
  );
}

export default function CommunitySidebar(props: CommunitySidebarProps) {
  return (
    <aside className="bg-background border-border/60 sticky top-0 z-30 hidden h-screen w-72 shrink-0 flex-col overflow-visible border-l px-2.5 pt-2.5 pb-6 xl:flex">
      <div className="shrink-0 pb-4">
        <SearchField />
      </div>

      <div className="hide-native-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto">
        <CommunitySidebarCards {...props} />
        <SidebarFooterLinks />
      </div>
    </aside>
  );
}
