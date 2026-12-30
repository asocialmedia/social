"use client";

import type { PostsPage } from "@asm/db";
import type { GustFollowingAvatar } from "@asm/ui/lib/gust-header";
import {
  discoveryFeedOptions,
  discoveryFeedPress,
  discoveryMenuMotion,
  followingFleetAvatars,
} from "@asm/ui/lib/home-feed-controls";
import type { DiscoveryFleetFeed } from "@asm/ui/lib/home-feed-controls";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@asm/ui/shadui/dropdown-menu";
import { TabsList } from "@asm/ui/shadui/tabs";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { ChevronDown, Flame, Sparkles } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useState, useId, useRef } from "react";

import { AnimatedTabTrigger } from "@/components/home/feedview/animated-tab-trigger";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { useFeedReselect } from "@/hooks/feed/use-feed-reselect";
import kyInstance from "@/lib/ky";
import { cn } from "@/lib/utils";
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
  const reducedMotion = useReducedMotion();
  const trigger = useRef<HTMLButtonElement>(null);
  const headerPressed = useRef(false);
  const [triggerHeight, setTriggerHeight] = useState(0);
  const [closing, setClosing] = useState<DiscoveryFleetFeed | "dismiss" | null>(
    null
  );
  const timing = closing ? discoveryMenuMotion.close : discoveryMenuMotion.open;
  const transition = {
    duration: reducedMotion ? 0 : timing.durationMs / 1000,
    ease: timing.ease,
  };
  const { current, alternative } = discoveryFeedOptions(discovery);
  const CurrentIcon = discovery === "personalized" ? Sparkles : Flame;
  const AlternativeIcon = discovery === "personalized" ? Flame : Sparkles;
  const controlsId = useId();
  const reselectDiscovery = useFeedReselect(active === discovery, () =>
    onChange(discovery)
  );
  const finishClose = () => {
    if (!closing) {
      return;
    }
    setTriggerHeight(0);
    setClosing(null);
    if (closing !== "dismiss") {
      onChange(closing);
    }
  };
  return (
    <div
      className="flex min-w-0 items-center justify-center font-sans md:hidden"
      data-home-feed-controls
    >
      <DropdownMenu
        open={triggerHeight > 0 && active === discovery}
        onOpenChange={(open) => {
          headerPressed.current = false;
          const action = discoveryFeedPress(active, discovery);
          if (!open) {
            setClosing((previous) => previous ?? "dismiss");
          } else if (action.type === "navigate") {
            onChange(action.feed);
          } else {
            setClosing(null);
            setTriggerHeight(trigger.current?.offsetHeight ?? 0);
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            ref={trigger}
            {...reselectDiscovery}
            aria-label={`${current.label}, choose Fleets feed`}
            className={cn(
              "relative flex min-h-11 shrink-0 items-center gap-1 px-3 text-sm whitespace-nowrap",
              active === discovery
                ? "text-foreground font-semibold"
                : "text-muted-foreground font-medium"
            )}
          >
            <span
              className="relative flex min-h-11 items-center"
              data-home-discovery-label
            >
              {current.label}
              {active === discovery ? (
                <motion.span
                  aria-hidden
                  className="absolute inset-x-0 bottom-0 mx-auto h-1 w-[60%] rounded-full bg-linear-to-b from-[#ff9500] to-[#e65500]"
                  layout={!reducedMotion}
                  data-home-discovery-indicator
                />
              ) : null}
            </span>
            <ChevronDown className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          asChild
          align="end"
          collisionPadding={6}
          sideOffset={-triggerHeight}
          className="flex min-w-[calc(var(--radix-dropdown-menu-trigger-width)+1.75rem)] animate-none! flex-col p-0 font-sans text-sm transition-none duration-0 data-[side=top]:flex-col-reverse"
        >
          <motion.div
            initial={
              reducedMotion ? false : { height: triggerHeight, opacity: 0 }
            }
            animate={
              closing
                ? { height: triggerHeight, opacity: 0 }
                : { height: "auto", opacity: 1 }
            }
            transition={transition}
            onAnimationComplete={finishClose}
          >
            <button
              type="button"
              tabIndex={-1}
              aria-label={`${current.label}, close feed menu`}
              onPointerDown={() => {
                headerPressed.current = true;
              }}
              onClick={(event) => {
                // Radix opens on pointerdown. A touch can finish on the new header.
                if (headerPressed.current || event.detail === 0) {
                  setClosing("dismiss");
                }
              }}
              style={{ height: triggerHeight - 2 }}
              className="text-foreground flex shrink-0 cursor-pointer items-center justify-end gap-1 px-[11px] font-semibold whitespace-nowrap"
            >
              <CurrentIcon
                aria-hidden
                className="text-primary mr-2 size-4"
                fill="currentColor"
              />
              {current.label}
              <motion.span
                aria-hidden
                initial={reducedMotion ? false : { rotate: 0 }}
                animate={{ rotate: closing ? 0 : 180 }}
                transition={transition}
              >
                <ChevronDown className="size-3.5" />
              </motion.span>
            </button>
            <span aria-hidden className="bg-border mx-2.5 h-px shrink-0" />
            <DropdownMenuItem
              className="pill-3d-hover m-1 shrink-0 gap-3 rounded-lg px-[7px] whitespace-nowrap"
              onSelect={(event) => {
                event.preventDefault();
                setClosing((previous) => previous ?? alternative.value);
              }}
            >
              <AlternativeIcon
                aria-hidden
                className="size-4"
                fill="currentColor"
              />
              {alternative.label}
            </DropdownMenuItem>
          </motion.div>
        </DropdownMenuContent>
      </DropdownMenu>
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
