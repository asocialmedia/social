"use client";

import type { UserData } from "@asm/db";
import { Button } from "@asm/ui/shadui/button";
import { Separator } from "@asm/ui/shadui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@asm/ui/shadui/tooltip";
import asmLogo from "@assets/asm.png";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Compass,
  Globe,
  Home,
  MessagesSquare,
  Moon,
  PenSquare,
  Search,
  Sun,
  User,
  Users,
} from "lucide-react";
import { useTheme } from "next-themes";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type React from "react";
import { useCallback } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { JoinedCommunitiesRail } from "@/components/communities/rails/joined-communities-rail";
import { LinkStatusHint } from "@/components/layouts/feedback/link-status-hint";
import { RecentChatsRail } from "@/components/messages/recent-chats-rail";
import { useSpotlight } from "@/components/search/spotlight-provider";
import { warmWorld } from "@/components/world/world-browse";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { useUnreadNotificationCount } from "@/hooks/notifications/use-unread-notification-count";
import { useBookmarkCount } from "@/hooks/posts/use-bookmark-count";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useOpenComposer } from "@/hooks/use-open-composer";
import { useUserDataQuery } from "@/hooks/users/use-user-data-query";
import { useRefreshConversationList } from "@/lib/messages/conversation-list-query";
import { useMessageActivity } from "@/lib/messages/use-message-activity";
import { useUnreadMessageCount } from "@/lib/messages/use-unread-messages";
import { reselectFeedNavigation } from "@/lib/posts/feed-navigation";
import { profilePath } from "@/lib/users/profile-path";
import { cn, isRouteActive } from "@/lib/utils";
import { useActiveCommunityStore } from "@/store/active-community-store";
import { useSidebarStore } from "@/store/sidebar-store";

import UserProfilePopover from "./left/user-profile-popover";

interface LeftSidebarProps {
  userData: UserData | null;
}

interface NavItem {
  count?: number;
  href: string;
  icon: typeof Home;
  label: string;
  requiresAuth?: boolean;
  /** Silhouette icons (bookmark, bell, bubble, users) fill cleanly; compound
   * icons (house door, compass needle, search handle) blob when filled, so
   * they stay hollow even while active. */
  fillable?: boolean;
}

const PRIMARY_ITEMS: NavItem[] = [
  { href: "/", icon: Home, label: "Home" },
  { href: "/search", icon: Search, label: "Search" },
  { href: "/discover", icon: Compass, label: "Explore" },
  { href: "/gusts", icon: Clapperboard, label: "Gusts" },
  { href: "/world", icon: Globe, label: "World" },
  {
    fillable: true,
    href: "/communities",
    icon: Users,
    label: "Communities",
  },
  {
    fillable: true,
    href: "/bookmarks",
    icon: Bookmark,
    label: "Bookmarks",
    requiresAuth: true,
  },
];

const SECONDARY_ITEMS: NavItem[] = [
  {
    fillable: true,
    href: "/notifications",
    icon: Bell,
    label: "Notifications",
    requiresAuth: true,
  },
  {
    fillable: true,
    href: "/messages",
    icon: MessagesSquare,
    label: "Messages",
    requiresAuth: true,
  },
];

// Logged-in users get the live profile popover; guests never reach this
// component because LeftSidebar only renders it when userData is present.
const SidebarUserArea: React.FC<{
  compact?: boolean;
  userData: UserData;
}> = ({ compact, userData }) => {
  const { data: liveUserData } = useUserDataQuery(userData);
  return <UserProfilePopover compact={compact} userData={liveUserData} />;
};

const renderActionItem = ({
  label,
  icon: Icon,
  onClick,
}: {
  label: string;
  icon: typeof Home;
  onClick: () => void;
}) => (
  <button
    className="group pill-3d-hover text-foreground hover:text-foreground flex w-full items-center gap-3 rounded-2xl border border-transparent px-3 py-2.5 text-left text-base transition-all duration-200 ease-out"
    key={label}
    onClick={onClick}
    type="button"
  >
    <Icon className="h-6 w-6 shrink-0" />
    <span className="min-w-0 flex-1">{label}</span>
  </button>
);

const renderCollapsedActionItem = ({
  label,
  icon: Icon,
  onClick,
}: {
  label: string;
  icon: typeof Home;
  onClick: () => void;
}) => (
  <Tooltip key={label}>
    <TooltipTrigger asChild>
      <button
        aria-label={label}
        className="sidebar-icon-hover text-foreground group flex size-10 items-center justify-center rounded-full"
        onClick={onClick}
        type="button"
      >
        <Icon className="h-5 w-5 shrink-0" />
      </button>
    </TooltipTrigger>
    <TooltipContent className="tooltip-3d" side="right" sideOffset={12}>
      {label}
    </TooltipContent>
  </Tooltip>
);

const LeftSidebar: React.FC<LeftSidebarProps> = ({ userData }) => {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useSession();
  const queryClient = useQueryClient();
  const handleWorldIntent = () => warmWorld(queryClient, user?.id ?? "");
  const isLoggedIn = Boolean(user);
  const { goToLogin } = useRequireAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useIsHydrated();
  const { data: bookmarkCount } = useBookmarkCount();
  const { data: unreadNotificationCount } = useUnreadNotificationCount();
  const unreadMessageCount = useUnreadMessageCount();
  const { openSpotlight } = useSpotlight();
  // Context-aware: scopes the composer to the community being viewed when the
  // reader can post there. See useOpenComposer.
  const openComposer = useOpenComposer();
  // The same scope, read for its LABEL: the button says where the post will
  // land instead of a bare "Create Post". Kept in step with the action above by
  // reading the identical condition (community set AND the viewer may post).
  const activeCommunity = useActiveCommunityStore((state) => state.community);
  const canPostInActiveCommunity = useActiveCommunityStore(
    (state) => state.canPost
  );
  const composerTarget =
    activeCommunity && canPostInActiveCommunity ? activeCommunity : null;
  const composeLabel = composerTarget
    ? `Post in a/${composerTarget.slug}`
    : "Create Post";
  const { isCollapsed, toggleCollapsed } = useSidebarStore();
  const desktop = useMediaQuery("(min-width: 64rem)");
  const showRecentChats = desktop && !isCollapsed;
  const refreshConversationList = useRefreshConversationList(user?.id);
  useMessageActivity(
    refreshConversationList,
    showRecentChats || pathname === "/messages"
  );

  const handleToggleTheme = useCallback(() => {
    setTheme(resolvedTheme === "dark" ? "light" : "dark");
  }, [resolvedTheme, setTheme]);

  const handleOpenComposer = useCallback(() => {
    openComposer();
  }, [openComposer]);

  const withSecondaryCount = useCallback(
    (item: NavItem): NavItem => {
      if (item.href === "/notifications") {
        return { ...item, count: unreadNotificationCount?.unreadCount ?? 0 };
      }
      if (item.href === "/messages") {
        return { ...item, count: unreadMessageCount };
      }
      return item;
    },
    [unreadMessageCount, unreadNotificationCount]
  );

  const queryString = searchParams.toString();
  const currentHref = queryString ? `${pathname}?${queryString}` : pathname;

  const primaryItems = PRIMARY_ITEMS;
  const secondaryItems = SECONDARY_ITEMS;

  const renderItem = ({
    count,
    href,
    label,
    icon: Icon,
    requiresAuth,
    fillable = false,
  }: NavItem) => {
    const isActive = isRouteActive(currentHref, href);
    const className = cn(
      "group flex w-full items-center gap-3 rounded-2xl border border-transparent px-3 py-2.5 text-left text-base transition-all duration-200 ease-out",
      isActive
        ? "pill-nav-active"
        : "pill-3d-hover text-foreground hover:text-foreground"
    );

    const inner = (
      <>
        <Icon
          className={cn(
            "h-6 w-6 shrink-0",
            isActive && fillable && "fill-current"
          )}
        />
        <span className="min-w-0 flex-1">{label}</span>
        <LinkStatusHint active={isActive} href={href} className="size-5" />
        {count !== undefined && count > 0 ? (
          <span className="border-border/60 bg-muted/50 text-muted-foreground flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums">
            {count}
          </span>
        ) : null}
      </>
    );

    if (requiresAuth && !isLoggedIn) {
      return (
        <button
          className={className}
          key={href}
          onClick={goToLogin}
          type="button"
        >
          {inner}
        </button>
      );
    }

    return (
      <Link
        className={className}
        href={href}
        onFocus={href === "/world" && !isActive ? handleWorldIntent : undefined}
        onPointerEnter={
          href === "/world" && !isActive ? handleWorldIntent : undefined
        }
        onPointerDown={
          href === "/world" && !isActive ? handleWorldIntent : undefined
        }
        prefetch={href === "/" || href === "/world" ? null : false}
        onNavigate={(event) =>
          reselectFeedNavigation(href, pathname, event, searchParams)
        }
        key={href}
      >
        {inner}
      </Link>
    );
  };

  const renderCollapsedItem = ({
    count,
    href,
    label,
    icon: Icon,
    requiresAuth = false,
    fillable = false,
  }: NavItem) => {
    const isActive = isRouteActive(currentHref, href);
    // Every rail control uses this one hover, the profile entry included. No
    // rail item gets a second recipe; a stacked one read as a glow.
    const className = cn(
      "group relative flex size-10 items-center justify-center rounded-full",
      isActive ? "pill-nav-active" : "sidebar-icon-hover text-foreground"
    );

    const icon = (
      <>
        <Icon
          className={cn(
            "h-5 w-5 shrink-0",
            isActive && fillable && "fill-current"
          )}
        />
        {count !== undefined && count > 0 ? (
          <span className="border-border/60 bg-muted/50 text-muted-foreground absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full border px-1 text-[10px] font-semibold tabular-nums">
            {count}
          </span>
        ) : null}
      </>
    );

    const inner =
      requiresAuth && !isLoggedIn ? (
        <button
          aria-label={label}
          className={className}
          onClick={goToLogin}
          type="button"
        >
          {icon}
        </button>
      ) : (
        <Link
          aria-label={label}
          className={className}
          href={href}
          onFocus={
            href === "/world" && !isActive ? handleWorldIntent : undefined
          }
          onPointerEnter={
            href === "/world" && !isActive ? handleWorldIntent : undefined
          }
          onPointerDown={
            href === "/world" && !isActive ? handleWorldIntent : undefined
          }
          prefetch={href === "/" || href === "/world" ? null : false}
          onNavigate={(event) =>
            reselectFeedNavigation(href, pathname, event, searchParams)
          }
        >
          {icon}
        </Link>
      );

    return (
      <Tooltip key={href}>
        <TooltipTrigger asChild>{inner}</TooltipTrigger>
        <TooltipContent className="tooltip-3d" side="right" sideOffset={12}>
          {label}
        </TooltipContent>
      </Tooltip>
    );
  };

  const profileItem: NavItem = {
    fillable: true,
    href: user ? profilePath(user.username) : "",
    icon: User,
    label: "Profile",
    requiresAuth: true,
  };

  const themeToggleButton = (
    <button
      aria-label={
        mounted && resolvedTheme === "dark"
          ? "Switch to light mode"
          : "Switch to dark mode"
      }
      className="pill-3d-hover group text-muted-foreground my-auto flex size-10 shrink-0 items-center justify-center self-center rounded-full"
      onClick={handleToggleTheme}
      type="button"
    >
      {mounted && resolvedTheme === "dark" ? (
        <Sun className="h-5 w-5" />
      ) : (
        <Moon className="h-5 w-5" />
      )}
    </button>
  );

  if (isCollapsed) {
    return (
      <aside className="bg-background border-border/60 sticky top-0 hidden h-screen w-16 shrink-0 flex-col items-center border-r py-5 transition-[width] duration-300 ease-in-out lg:flex">
        <TooltipProvider delayDuration={0}>
          {/* Top-pinned: expand sidebar toggle */}
          <div className="flex shrink-0 flex-col items-center">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  aria-label="Expand sidebar"
                  className="icon-btn-3d flex size-10 items-center justify-center rounded-full"
                  onClick={toggleCollapsed}
                  type="button"
                >
                  <ChevronRight className="size-5" />
                </button>
              </TooltipTrigger>
              <TooltipContent
                className="tooltip-3d"
                side="right"
                sideOffset={12}
              >
                Expand sidebar
              </TooltipContent>
            </Tooltip>
          </div>

          {/* All options vertically centered as an icon rail */}
          <div className="hide-native-scrollbar flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto">
            <div className="my-auto flex w-full flex-col items-center gap-1.5 py-4">
              {/* App icon */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link
                    aria-label="asocialmedia home"
                    className="mb-3 block"
                    href="/"
                  >
                    <div className="relative h-9 w-12">
                      <Image
                        alt="asocialmedia"
                        className="object-contain"
                        fill
                        loading="eager"
                        sizes="48px"
                        src={asmLogo}
                      />
                    </div>
                  </Link>
                </TooltipTrigger>
                <TooltipContent
                  className="tooltip-3d"
                  side="right"
                  sideOffset={12}
                >
                  Home
                </TooltipContent>
              </Tooltip>

              <nav className="flex flex-col items-center gap-1.5">
                {primaryItems.map((item) => {
                  if (item.href === "/search") {
                    return renderCollapsedActionItem({
                      icon: item.icon,
                      label: item.label,
                      onClick: () => openSpotlight(),
                    });
                  }

                  return renderCollapsedItem(
                    item.href === "/bookmarks"
                      ? { ...item, count: bookmarkCount?.totalCount }
                      : item
                  );
                })}
              </nav>

              <Separator className="bg-border/60 my-3 w-8" />

              <nav className="flex flex-col items-center gap-1.5">
                {secondaryItems.map((item) =>
                  renderCollapsedItem(withSecondaryCount(item))
                )}

                {isLoggedIn ? renderCollapsedItem(profileItem) : null}
              </nav>

              {userData ? (
                <SidebarUserArea compact userData={userData} />
              ) : null}
            </div>
          </div>

          {/* Bottom-pinned: Create Post above the theme toggle */}
          <div className="mt-2 flex shrink-0 flex-col items-center gap-2">
            {isLoggedIn ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label={composeLabel}
                    className="follow-btn-3d flex size-10 items-center justify-center"
                    onClick={handleOpenComposer}
                    type="button"
                  >
                    <PenSquare className="size-4.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent
                  className="tooltip-3d"
                  side="right"
                  sideOffset={12}
                >
                  {composeLabel}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {themeToggleButton}
          </div>
        </TooltipProvider>
      </aside>
    );
  }

  return (
    <aside className="bg-background border-border/60 sticky top-0 hidden h-dvh w-72 shrink-0 flex-col border-r px-2.5 pt-2.5 pb-5 transition-[width] duration-300 ease-in-out lg:flex">
      <div className="mb-8 flex shrink-0 items-center justify-between gap-2 px-2">
        <Link href="/">
          <div className="relative h-11 w-14.5">
            <Image
              alt="asocialmedia"
              className="object-contain"
              fill
              loading="eager"
              sizes="58px"
              src={asmLogo}
            />
          </div>
        </Link>
        <button
          aria-label="Collapse sidebar"
          className="icon-btn-3d flex size-9 items-center justify-center rounded-full"
          onClick={toggleCollapsed}
          type="button"
        >
          <ChevronLeft className="size-4.5" />
        </button>
      </div>

      <nav className="hide-native-scrollbar flex min-h-0 flex-col gap-1 overflow-y-auto overscroll-contain">
        {primaryItems.map((item) => {
          if (item.href === "/search") {
            return renderActionItem({
              icon: item.icon,
              label: item.label,
              onClick: () => openSpotlight(),
            });
          }

          return (
            <div key={item.href}>
              {renderItem(
                item.href === "/bookmarks"
                  ? { ...item, count: bookmarkCount?.totalCount }
                  : item
              )}
              {item.href === "/communities" ? <JoinedCommunitiesRail /> : null}
            </div>
          );
        })}

        <Separator className="bg-border/60 my-3 shrink-0" />

        {secondaryItems.map((item) => (
          <div key={item.href}>
            {renderItem(withSecondaryCount(item))}
            {item.href === "/messages" && showRecentChats && user ? (
              <RecentChatsRail userId={user.id} />
            ) : null}
          </div>
        ))}

        {renderItem(profileItem)}
      </nav>

      <div className="mt-auto flex shrink-0 flex-col gap-3">
        {isLoggedIn ? (
          <Button
            className="h-12 w-full rounded-2xl px-6 py-3"
            onClick={handleOpenComposer}
            variant="premium"
          >
            <PenSquare className="mr-1 h-5! w-5! shrink-0" />
            {/* Truncated: a slug can run to 21 characters, and the label must
                never push the button wider than its column. */}
            <span className="truncate">{composeLabel}</span>
          </Button>
        ) : null}

        <div className="flex items-stretch gap-2">
          {userData ? <SidebarUserArea userData={userData} /> : null}

          {themeToggleButton}
        </div>
      </div>
    </aside>
  );
};

export default LeftSidebar;
