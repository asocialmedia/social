"use client";

import { Button } from "@asm/ui/shadui/button";
import asmLogo from "@assets/asm.png";
import { ArrowLeft, Bell, Search, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type React from "react";

import { useSession } from "@/app/(main)/session-provider";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { useSpotlight } from "@/components/search/spotlight-provider";
import { useUnreadNotificationCount } from "@/hooks/notifications/use-unread-notification-count";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { reselectFeedNavigation } from "@/lib/posts/feed-navigation";
import { profilePath } from "@/lib/users/profile-path";
import { cn } from "@/lib/utils";

import { MobileProfileSidebar } from "./mobile-profile-sidebar";

const MobileTopBar: React.FC<{
  backHref?: string;
  onBack?: () => void;
  search?: { expanded: boolean; label: string; onToggle: () => void };
}> = ({ backHref, onBack, search }) => {
  const { user } = useSession();
  const { openSpotlight } = useSpotlight();
  const { data: notificationData } = useUnreadNotificationCount();
  const isHydrated = useIsHydrated();

  const pathname = usePathname();
  const isNotifications = pathname.startsWith("/notifications");
  const canGoBack = Boolean(backHref || onBack);

  const unreadCount = isHydrated ? (notificationData?.unreadCount ?? 0) : 0;

  const profileTrigger = () => {
    if (!user) {
      return null;
    }
    if (isHydrated) {
      return <MobileProfileSidebar key={user.id} user={user} />;
    }
    return (
      <Link className="shrink-0" href={profilePath(user.username)}>
        <UserAvatar
          avatarUrl={user.avatarUrl ?? user.image}
          className="h-10 w-10"
          priority
        />
      </Link>
    );
  };

  return (
    <div className="border-border/60 relative flex items-center gap-2 border-b px-3 py-2 md:hidden">
      <div
        className={cn(
          "flex shrink-0 items-center gap-2",
          canGoBack ? "w-auto" : "w-10"
        )}
      >
        {onBack ? (
          <button
            aria-label="Go back"
            className="icon-btn-3d flex size-8 items-center justify-center rounded-full"
            onClick={onBack}
            type="button"
          >
            <ArrowLeft className="size-4" />
          </button>
        ) : null}
        {backHref ? (
          <Link
            aria-label="Back to profile"
            className="icon-btn-3d flex size-8 items-center justify-center rounded-full"
            href={backHref}
          >
            <ArrowLeft className="size-4" />
          </Link>
        ) : null}
        {profileTrigger()}
      </div>

      {/* Out of flow and pinned to the bar's own centerline: the side columns
          have different widths, so centering within the leftover space would
          keep the logo off-center relative to the full-width bar. */}
      <Link
        aria-label="asocialmedia, Home"
        className="absolute left-1/2 grid h-11 w-14 shrink-0 -translate-x-1/2 place-items-center"
        href="/"
        onNavigate={(event) => reselectFeedNavigation("/", pathname, event)}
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

      <div
        className={cn(
          "ml-auto flex shrink-0 items-center justify-end gap-2",
          user && "w-22",
          !user && !search && "w-10"
        )}
      >
        {user ? (
          <Link
            aria-label="Notifications"
            className={cn(
              "icon-btn-3d flex h-9 w-9 items-center justify-center rounded-full transition-all! duration-300! ease-out! hover:scale-105 active:scale-95",
              isNotifications && "pill-nav-active"
            )}
            href="/notifications"
          >
            <span className="relative">
              <Bell
                className={cn(
                  "size-5",
                  isNotifications ? "text-primary fill-current" : ""
                )}
              />
              {unreadCount > 0 ? (
                <span className="absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full border border-[hsl(var(--background-alt))] bg-gradient-to-b from-[#ff9500] to-[#e65500] px-1 text-[9px] font-semibold text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25),0_1px_2px_rgba(0,0,0,0.2)]">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              ) : null}
            </span>
          </Link>
        ) : (
          <Button
            asChild
            className="h-8 rounded-full px-3.5 text-xs font-semibold"
            variant="premium"
          >
            <Link href="/login">Log in</Link>
          </Button>
        )}
        {user || search ? (
          <button
            aria-label={search?.label ?? "Search"}
            aria-expanded={search?.expanded}
            className="icon-btn-3d flex h-9 w-9 items-center justify-center rounded-full transition-all! duration-300! ease-out! hover:scale-105 active:scale-95"
            onClick={search?.onToggle ?? (() => openSpotlight())}
            type="button"
          >
            {search?.expanded ? (
              <X className="size-5" />
            ) : (
              <Search className="size-5" />
            )}
          </button>
        ) : null}
      </div>
    </div>
  );
};

export default MobileTopBar;
