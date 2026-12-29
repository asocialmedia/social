"use client";

import MobileTopBar from "@/components/layouts/navigation/mobile/mobile-top-bar";

import CommunityFeed from "./community-feed";
import CommunityPostsWorkspace from "./community-posts-workspace";
import { useCommunityWorkspace } from "./community-workspace-context";

export function CommunityPostsView() {
  const {
    community,
    membership,
    navigation,
    navigationTriggerRef,
    stats,
    subscribed,
  } = useCommunityWorkspace();
  return (
    <CommunityPostsWorkspace
      mobileTopBar={<MobileTopBar />}
      community={community}
      members={stats.members}
      membership={membership}
      subscribed={subscribed}
      navigationOpen={navigation.open}
      navigationModalOpen={navigation.open && !navigation.desktop}
      onOpenNavigation={() => navigation.setOpen(true)}
      navigationTriggerRef={navigationTriggerRef}
    >
      {(scrollRef) => (
        <CommunityFeed
          rules={community.rules}
          slug={community.slug}
          scrollRef={scrollRef}
        />
      )}
    </CommunityPostsWorkspace>
  );
}
