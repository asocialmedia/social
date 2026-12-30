"use client";

import type { UserData } from "@asm/db";
import { profileCover } from "@asm/ui/lib/profile-cover";
import { profileNavigation } from "@asm/ui/lib/profile-navigation";
import { Button } from "@asm/ui/shadui/button";
import {
  Sheet,
  SheetClose,
  SheetTitle,
  SheetTrigger,
} from "@asm/ui/shadui/sheet";
import asmLogo from "@assets/asm.png";
import { useQuery } from "@tanstack/react-query";
import {
  Bookmark,
  Flame,
  PenSquare,
  Info,
  LogOut,
  MessagesSquare,
  Settings2,
  UserRound,
  Users,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useContext, useRef, useState } from "react";

import { ProfileIdentity } from "@/components/home/sidebars/left/profile-identity";
import { SidebarThemeToggle } from "@/components/home/sidebars/left/sidebar-theme-toggle";
import { LogoutDialog } from "@/components/layouts/dialogs/logout-dialog";
import Spinner3D from "@/components/layouts/feedback/spinner-3d";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { useLogout } from "@/hooks/auth/use-logout";
import { useBookmarkCount } from "@/hooks/posts/use-bookmark-count";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useOpenComposer } from "@/hooks/use-open-composer";
import { useSidebarSwipe } from "@/hooks/use-sidebar-swipe";
import { getAuraFlameClass } from "@/lib/aura/aura";
import type { SessionContextValue } from "@/lib/auth/session-context";
import kyInstance from "@/lib/ky";
import { getUserCount, getUserPostCount } from "@/lib/types";
import { profilePath } from "@/lib/users/profile-path";
import { cn, formatNumber, isRouteActive } from "@/lib/utils";
import { getSecureImageUrl } from "@/lib/utils/image-url";

import SidebarRevealContent from "../sidebar-reveal-content";
import { ProfileSidebarHost } from "./profile-sidebar-host";

const RecentChatsRail = dynamic(() =>
  import("@/components/messages/recent-chats-rail").then(
    (module) => module.RecentChatsRail
  )
);

const JoinedCommunitiesRail = dynamic(() =>
  import("@/components/communities/rails/joined-communities-rail").then(
    (module) => module.JoinedCommunitiesRail
  )
);

const defaultCover = `data:image/svg+xml,${encodeURIComponent(profileCover)}`;

const icons = {
  Bookmark,
  MessagesSquare,
  UserRound,
  Users,
};

function ProfileCounts({ userData }: { userData: UserData }) {
  const href = profilePath(userData.username);
  const counts = [
    { label: "Posts", value: getUserPostCount(userData), href },
    {
      label: "Followers",
      value: getUserCount(userData, "followers"),
      href: `${href}/followers`,
    },
    {
      label: "Following",
      value: getUserCount(userData, "following"),
      href: `${href}/following`,
    },
  ];
  return (
    <div className="well-3d mx-1.5 mb-1.5 grid rounded-xl @[13rem]:grid-cols-3">
      {counts.map((item) => (
        <SheetClose asChild key={item.label}>
          <Link
            href={item.href}
            className="hover:text-primary flex min-h-12 flex-row-reverse items-center justify-between gap-0.5 px-3 @[13rem]:flex-col @[13rem]:justify-center @[13rem]:px-0"
          >
            <span className="text-base leading-5 font-semibold tabular-nums">
              {formatNumber(item.value)}
            </span>
            <span className="text-muted-foreground text-xs">{item.label}</span>
          </Link>
        </SheetClose>
      ))}
    </div>
  );
}

export function MobileProfileSidebar({
  user,
}: {
  user: NonNullable<SessionContextValue["user"]>;
}) {
  const [open, setOpen] = useState(false);
  const {
    data: userData,
    isError,
    refetch,
  } = useQuery({
    ...(!open && (user.avatarUrl || user.image) ? { enabled: false } : {}),
    queryFn: () => kyInstance.get(`/api/users/${user.id}`).json<UserData>(),
    queryKey: ["user", user.id],
    staleTime: 1000 * 60 * 5,
  });

  const username = userData?.username ?? user.username;
  const host = useContext(ProfileSidebarHost);
  const wide = useMediaQuery("(min-width: 48rem)");
  const openComposer = useOpenComposer();
  const composeAfterClose = useRef(false);
  const [failedBanner, setFailedBanner] = useState<string | null>(null);
  const banner = getSecureImageUrl(userData?.bannerUrl?.trim() ?? "");
  const { data: bookmarks } = useBookmarkCount(undefined, open);
  const {
    closeLogoutDialog,
    handleLogout,
    logoutDialogOpen,
    openLogoutDialog,
  } = useLogout();
  if (open && wide) {
    setOpen(false);
  }
  // Leave edge gestures to the current page until the avatar opens the menu.
  useSidebarSwipe(open ? host : null, "left", setOpen);

  const avatarUrl = userData
    ? userData.avatarUrl
    : (user.avatarUrl ?? user.image);
  const profileHref = profilePath(username);
  const pathname = usePathname();
  const selectedChat = useSearchParams().get("c");

  return (
    <>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <button
            type="button"
            aria-label={`Open profile menu for ${username}`}
            className={cn(
              "sidebar-icon-hover flex size-10 shrink-0 items-center justify-center rounded-full",
              open && "invisible"
            )}
          >
            <UserAvatar avatarUrl={avatarUrl} className="size-9" priority />
          </button>
        </SheetTrigger>
        <SidebarRevealContent
          host={host}
          side="left"
          className="overflow-visible p-0"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (composeAfterClose.current) {
              event.preventDefault();
              composeAfterClose.current = false;
              openComposer();
            }
          }}
        >
          <SheetTitle className="sr-only">Account for @{username}</SheetTitle>
          <div className="flex min-h-0 w-screen flex-1 flex-col">
            <header className="relative flex h-[calc(env(safe-area-inset-top)+clamp(7rem,16dvh,9rem))] shrink-0 items-start justify-between pt-[calc(env(safe-area-inset-top)+0.75rem)] pr-[calc(100%-var(--sidebar-reveal-width)+0.75rem)] pl-[calc(env(safe-area-inset-left)+0.75rem)]">
              <Image
                key={banner}
                src={banner && banner !== failedBanner ? banner : defaultCover}
                onError={() => setFailedBanner(banner)}
                alt=""
                width={400}
                height={200}
                unoptimized
                className="absolute inset-0 size-full object-cover"
              />
              <div className="from-background via-background/55 absolute inset-0 bg-linear-to-t via-25% to-transparent to-75%" />
              <SheetClose asChild>
                <Link
                  href="/"
                  aria-label="Home"
                  className="relative mr-auto flex h-12 items-center"
                >
                  <Image
                    src={asmLogo}
                    alt="asocialmedia"
                    width={58}
                    height={44}
                    className="h-11 w-14.5 object-contain"
                    priority
                  />
                </Link>
              </SheetClose>
              <SheetClose asChild>
                <Link
                  href="/about"
                  aria-label="About"
                  className="icon-btn-3d relative mr-2 flex size-10 items-center justify-center"
                >
                  <Info className="size-5" />
                </Link>
              </SheetClose>
              <SheetClose
                aria-label="Close profile menu"
                className="icon-btn-3d relative flex size-10 items-center justify-center"
              >
                <X className="size-5" />
              </SheetClose>
            </header>
            <div className="hide-native-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
              <nav
                aria-label="Pages"
                className="hide-native-scrollbar flex w-[var(--sidebar-reveal-width)] shrink-0 flex-col gap-1 py-1 pr-3 pl-[calc(env(safe-area-inset-left)+0.75rem)] [@media(min-height:36rem)]:min-h-0 [@media(min-height:36rem)]:shrink [@media(min-height:36rem)]:overflow-y-auto"
              >
                {profileNavigation.map((item) => {
                  const Icon = icons[item.icon];
                  const href = item.href ?? profileHref;
                  const active =
                    isRouteActive(pathname, href) &&
                    !(href === "/messages" && selectedChat);
                  return (
                    <div key={href}>
                      <SheetClose asChild>
                        <Link
                          href={href}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "group flex w-full items-center gap-3 rounded-2xl border border-transparent px-3 py-2.5 text-left text-base transition-all duration-200 ease-out",
                            active
                              ? "pill-nav-active"
                              : "pill-3d-hover text-foreground hover:text-foreground"
                          )}
                        >
                          <Icon className="size-6 shrink-0" />
                          <span className="min-w-0 flex-1">{item.label}</span>
                          {item.href === "/bookmarks" &&
                          bookmarks &&
                          bookmarks.totalCount > 0 ? (
                            <span className="chip-3d text-muted-foreground rounded-full! px-2 py-0.5 text-xs tabular-nums">
                              {formatNumber(bookmarks.totalCount)}
                            </span>
                          ) : null}
                        </Link>
                      </SheetClose>
                      {item.href === "/messages" ? (
                        <RecentChatsRail
                          userId={user.id}
                          onNavigate={() => setOpen(false)}
                        />
                      ) : null}
                      {item.href === "/communities" ? (
                        <JoinedCommunitiesRail
                          onNavigate={() => setOpen(false)}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </nav>
              <div className="@container mt-auto w-[var(--sidebar-reveal-width)] shrink-0 pt-4 pr-3 pb-1 pl-[calc(env(safe-area-inset-left)+0.75rem)]">
                <div className="mb-3 flex flex-wrap items-stretch gap-2.5">
                  {userData ? (
                    <div
                      className="surface-3d flex min-h-11 items-center gap-1.5 rounded-2xl px-2.5"
                      title={String(userData.aura)}
                    >
                      <Flame
                        className={cn(
                          "size-5 shrink-0",
                          getAuraFlameClass(userData.aura)
                        )}
                      />
                      <div className="flex flex-col">
                        <span className="text-muted-foreground text-xs leading-3.5">
                          Aura
                        </span>
                        <span className="text-sm leading-4 font-semibold tabular-nums">
                          {formatNumber(userData.aura)}
                        </span>
                      </div>
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    variant="premium"
                    className="h-auto min-h-11 flex-1 rounded-2xl px-3"
                    onClick={() => {
                      composeAfterClose.current = true;
                      setOpen(false);
                    }}
                  >
                    <PenSquare
                      aria-hidden="true"
                      className="size-4.5 shrink-0"
                    />
                    Create Post
                  </Button>
                </div>
                <section
                  aria-label="Your account"
                  className="panel-3d @container rounded-2xl! pt-1"
                >
                  {userData ? (
                    <>
                      <div className="flex items-center pr-2.5">
                        <SheetClose asChild>
                          <Link
                            href={profileHref}
                            className="flex min-w-0 flex-1 items-center gap-2 py-2.5 pr-1 pl-2.5 text-left"
                          >
                            <ProfileIdentity
                              badgeClassName="h-4 w-12 @[16rem]:h-5 @[16rem]:w-15"
                              userData={userData}
                            />
                          </Link>
                        </SheetClose>
                        <SheetClose asChild>
                          <Link
                            href="/settings"
                            aria-label="Settings"
                            className="icon-btn-3d flex size-10 shrink-0 items-center justify-center"
                          >
                            <Settings2 className="size-4.5" />
                          </Link>
                        </SheetClose>
                      </div>
                      <ProfileCounts userData={userData} />
                    </>
                  ) : (
                    <div className="flex min-h-28 items-center justify-center">
                      {isError ? (
                        <Button
                          variant="surface"
                          className="min-h-11"
                          onClick={() => refetch()}
                        >
                          Retry profile
                        </Button>
                      ) : (
                        <Spinner3D className="size-9" label="Loading profile" />
                      )}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 pt-3 pr-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pl-[calc(env(safe-area-inset-left)+1rem)]">
            <button
              type="button"
              className="btn-3d-surface flex min-h-11 items-center gap-2 rounded-full px-4 text-sm"
              onClick={() => {
                setOpen(false);
                openLogoutDialog();
              }}
            >
              <LogOut className="text-destructive size-4.5" />
              Log out
            </button>
            <SidebarThemeToggle />
          </footer>
        </SidebarRevealContent>
      </Sheet>
      <LogoutDialog
        onCloseAction={closeLogoutDialog}
        onLogoutAction={handleLogout}
        open={logoutDialogOpen}
      />
    </>
  );
}
