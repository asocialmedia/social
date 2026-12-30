"use client";

import type { PostsPage } from "@asm/db";
import type { GustFollowingAvatar } from "@asm/ui/lib/gust-header";
import { followingFleetAvatars } from "@asm/ui/lib/home-feed-controls";
import type { DiscoveryFleetFeed } from "@asm/ui/lib/home-feed-controls";
import { TabsList } from "@asm/ui/shadui/tabs";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { motion, useReducedMotion } from "motion/react";
import { useId } from "react";

import { AnimatedTabTrigger } from "@/components/home/feedview/animated-tab-trigger";
import { DiscoveryFeedMenu } from "@/components/home/feedview/discovery-feed-menu";
import UserAvatar from "@/components/layouts/user/user-avatar";
import kyInstance from "@/lib/ky";
import type { HomeTab } from "@/store/tab-store";

function FollowingAvatars({ userId }: { userId: string }) {
  const reducedMotion = useReducedMotion();
  const { data: feed } = useQuery<InfiniteData<PostsPage>>({
    enabled: false,
    queryFn: skipToken,
    queryKey: ["post-feed", "following", userId],
  });
  const { data: people } = useQuery({
    queryFn: () =>
      kyInstance
        .get(`/api/users/${encodeURIComponent(userId)}/following-list`)
        .json<GustFollowingAvatar[]>(),
    queryKey: ["gust-header-following-people", userId],
    staleTime: 60_000,
  });
  const avatars = followingFleetAvatars(
    feed?.pages.flatMap((page) => page.posts) ?? [],
    people ?? []
  );
  return (
    <span aria-hidden className="ml-1 flex -space-x-2">
      {avatars.map((person, index) => (
        <motion.span
          key={person.id}
          initial={{ opacity: 0, y: reducedMotion ? 0 : 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            delay: reducedMotion ? 0 : index * 0.035,
            duration: 0.18,
            ease: "easeOut",
          }}
          className="ring-background rounded-md ring-1"
          style={{ zIndex: 3 - index }}
        >
          <UserAvatar
            avatarUrl={person.avatarUrl}
            className="rounded-md!"
            seed={person.id}
            size={22}
          />
        </motion.span>
      ))}
    </span>
  );
}

export function HomeFeedControls({
  active,
  discovery,
  onChange,
  userId,
}: {
  active: HomeTab;
  discovery: DiscoveryFleetFeed;
  onChange: (tab: HomeTab) => void;
  userId?: string;
}) {
  const controlsId = useId();
  return (
    <div
      className="flex min-w-0 items-center justify-center font-sans md:hidden"
      data-home-feed-controls
    >
      <DiscoveryFeedMenu
        active={active}
        discovery={discovery}
        onChange={onChange}
        surface="Fleets"
      />
      <TabsList className="flex h-full items-center gap-0 bg-transparent p-0">
        <AnimatedTabTrigger
          active={active === "latest"}
          className="data-[state=active]:px-3 max-[360px]:px-2!"
          layoutId="home-mobile-tab-indicator"
          value="latest"
          id={`${controlsId}-latest`}
          onReselect={() => onChange("latest")}
        >
          Latest
        </AnimatedTabTrigger>
        <AnimatedTabTrigger
          active={active === "following"}
          className="data-[state=active]:px-3 max-[360px]:px-2!"
          layoutId="home-mobile-tab-indicator"
          value="following"
          id={`${controlsId}-following`}
          onReselect={() => onChange("following")}
          indicatorClassName="w-[60%] min-w-12"
        >
          Following
          {active === "following" && userId ? (
            <FollowingAvatars key={userId} userId={userId} />
          ) : null}
        </AnimatedTabTrigger>
      </TabsList>
    </div>
  );
}
