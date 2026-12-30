"use client";

import { useContext, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { AuthPromptCard } from "@/components/auth/shell/auth-prompt-card";
import TrendingTopics from "@/components/home/sidebars/right/trending-topics";
import { ProfileSidebarHost } from "@/components/layouts/navigation/mobile/profile-sidebar-host";
import { RightSidebarDrawer } from "@/components/layouts/navigation/right-sidebar-drawer";
import SearchField from "@/components/layouts/navigation/search-field";
import SidebarFooterLinks from "@/components/layouts/shell/sidebar-footer-links";
import PostHistoryCard from "@/components/posts/views/post-history-card";
import { FeedSourceMenu } from "@/components/protocols/feed-source-menu";
import { WhoToFollowSuggestions } from "@/components/recommendations/who-to-follow-suggestions";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSidebarSwipe } from "@/hooks/use-sidebar-swipe";

const desktop = "(min-width: 80rem)";

function HomeSidebarCards({ mediaQuery }: { mediaQuery?: string }) {
  const { user } = useSession();
  return (
    <>
      <TrendingTopics mediaQuery={mediaQuery} />
      {user ? (
        <>
          <WhoToFollowSuggestions key={user.id} mediaQuery={mediaQuery} />
          <PostHistoryCard mediaQuery={mediaQuery} />
        </>
      ) : (
        <AuthPromptCard
          description="Create an account to unlock the full asocialmedia experience."
          imageSize={72}
          title="Get your account"
        />
      )}
      <SidebarFooterLinks />
    </>
  );
}

export function HomeSidebarControl({ following }: { following: boolean }) {
  const wide = useMediaQuery(desktop);
  const host = useContext(ProfileSidebarHost);
  const [open, setOpen] = useState(false);
  if (wide && open) {
    setOpen(false);
  }
  // Leave horizontal swipes to the feed pager until the drawer is open.
  useSidebarSwipe(open ? host : null, "right", setOpen);
  if (wide) {
    return <FeedSourceMenu home following={following} />;
  }
  return (
    <RightSidebarDrawer
      host={host}
      title="Home sidebar"
      header={<FeedSourceMenu following={following} sidebar />}
      open={open}
      setOpen={setOpen}
    >
      <HomeSidebarCards />
    </RightSidebarDrawer>
  );
}

export default function RightSideBar() {
  return (
    <aside className="bg-background border-border/60 sticky top-0 z-30 hidden h-screen w-72 shrink-0 flex-col overflow-visible border-l px-2.5 pt-2.5 pb-6 xl:flex">
      <div className="shrink-0 pb-4">
        <SearchField />
      </div>
      <div className="hide-native-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto">
        <HomeSidebarCards mediaQuery={desktop} />
      </div>
    </aside>
  );
}
