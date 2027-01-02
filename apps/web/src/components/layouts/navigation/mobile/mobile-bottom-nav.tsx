"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  Clapperboard,
  Compass,
  Home,
  MessagesSquare,
  Globe,
  Users,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type React from "react";
import { useCallback, useEffect, useRef } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { LinkStatusHint } from "@/components/layouts/feedback/link-status-hint";
import { warmWorldOnIntent } from "@/components/world/world-intent";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { useHideOnPageScroll } from "@/hooks/use-hide-on-scroll";
import { useOpenComposer } from "@/hooks/use-open-composer";
import { useUnreadMessageCount } from "@/lib/messages/use-unread-messages";
import { reselectFeedNavigation } from "@/lib/posts/feed-navigation";
import { cn, formatNumber, isRouteActive } from "@/lib/utils";

interface MobileNavItem {
  href: string;
  icon: typeof Home;
  label: string;
  requiresAuth?: boolean;
}

// Three destinations a side, split by the centre compose action. The dock is
// icon-only; each tab's name lives in its aria-label and the orange tile carries
// the active state. Bookmarks and Settings are intentionally absent - both are
// already reachable from the mobile profile menu in the top bar.
const LEFT_ITEMS: MobileNavItem[] = [
  { href: "/", icon: Home, label: "Home" },
  { href: "/gusts", icon: Clapperboard, label: "Gusts" },
  { href: "/discover", icon: Compass, label: "Explore" },
];

const RIGHT_ITEMS: MobileNavItem[] = [
  {
    href: "/messages",
    icon: MessagesSquare,
    label: "Messages",
    requiresAuth: true,
  },
  { href: "/communities", icon: Users, label: "Communities" },
  {
    href: "/world",
    icon: Globe,
    label: "World",
  },
];

const formatCount = (count: number) =>
  count > 99 ? "99+" : formatNumber(count);

// A filled plus, not lucide's stroke-only `Plus`. The centre action is the one
// solid glyph in the dock, so it is a real filled path rather than a stroked
// outline pretending to be one.
const FilledPlus: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M14 4h-4v6H4v4h6v6h4v-6h6v-4h-6z" />
  </svg>
);

const MobileBottomNav: React.FC<{
  hidden?: boolean;
  sidebar?: boolean;
  closing?: boolean;
  onNavigate?: () => void;
}> = ({
  sidebar = false,
  closing = false,
  onNavigate,
  hidden: hiddenOverride,
}) => {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const holdTimer = useRef<number | null>(null);
  const holdFired = useRef(false);
  const { user } = useSession();
  const queryClient = useQueryClient();
  const handleWorldIntent = () =>
    warmWorldOnIntent(queryClient, user?.id ?? "");
  const isLoggedIn = Boolean(user);
  const { goToLogin } = useRequireAuth();
  const unreadMessageCount = useUnreadMessageCount();
  // Context-aware: scopes the composer to the community being viewed when the
  // reader can post there. See useOpenComposer.
  const openComposer = useOpenComposer();
  const hookHidden = useHideOnPageScroll();
  // A page with its own scroll container (communities) passes the same hide
  // signal that drives its top bar, so the dock moves in lockstep with it.
  // Deriving a second signal here from capture-phase document events desyncs
  // from the page's own listener during bottom overscroll, which flickers both.
  const hidden = closing || (hiddenOverride ?? hookHidden);
  const reduceMotion = useReducedMotion();
  const hiddenY = sidebar ? 28 : "calc(100% + 1rem)";

  const clearComposeHold = useCallback(() => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  }, []);
  useEffect(() => clearComposeHold, [clearComposeHold]);

  const isInsideActiveChat =
    pathname.startsWith("/messages") && Boolean(searchParams?.get("c"));

  useEffect(() => {
    if (isInsideActiveChat || hidden) {
      clearComposeHold();
    }
  }, [clearComposeHold, hidden, isInsideActiveChat]);

  if (isInsideActiveChat) {
    return null;
  }

  const renderTab = ({
    href,
    icon: Icon,
    label,
    requiresAuth,
  }: MobileNavItem) => {
    const isActive = isRouteActive(pathname, href);
    // The active treatment is the desktop sidebar's own `.pill-nav-active`, so
    // both navs speak one language: a tonal primary tint, a hairline primary
    // border and the inner lip, never a saturated fill.
    const className = cn(
      "group relative flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors duration-200 outline-none",
      isActive
        ? "pill-nav-active"
        : "pill-3d-hover text-muted-foreground hover:text-foreground"
    );

    const inner = (
      <>
        <LinkStatusHint active={isActive} href={href} className="size-5">
          <Icon className="size-5 transition-colors" />
        </LinkStatusHint>
        {href === "/messages" && unreadMessageCount > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 z-20 flex h-4 min-w-4 items-center justify-center rounded-full border border-[hsl(var(--background-alt))] bg-linear-to-b from-[#ff9500] to-[#e65500] px-1 text-[9px] font-semibold text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25),0_1px_2px_rgba(0,0,0,0.2)]">
            {formatCount(unreadMessageCount)}
          </span>
        ) : null}
      </>
    );

    if (requiresAuth && !isLoggedIn) {
      return (
        <button
          aria-label={label}
          className={className}
          key={href}
          onClick={() => {
            navigator.vibrate?.(8);
            onNavigate?.();
            goToLogin();
          }}
          type="button"
        >
          {inner}
        </button>
      );
    }

    return (
      <Link
        prefetch={false}
        aria-label={label}
        className={className}
        href={href}
        onFocus={href === "/world" && !isActive ? handleWorldIntent : undefined}
        onPointerEnter={
          href === "/world" && !isActive ? handleWorldIntent : undefined
        }
        onPointerDown={
          href === "/world" && !isActive ? handleWorldIntent : undefined
        }
        key={href}
        onClick={onNavigate}
        onNavigate={(event) => {
          if (!isActive) {
            navigator.vibrate?.(8);
          }
          reselectFeedNavigation(href, pathname, event, searchParams);
        }}
      >
        {inner}
      </Link>
    );
  };

  const handleCompose = (action: "post" | "camera") => {
    navigator.vibrate?.(action === "post" ? 8 : 20);
    onNavigate?.();
    if (!isLoggedIn) {
      goToLogin();
    } else if (action === "camera") {
      router.push("/camera");
    } else {
      openComposer();
    }
  };

  const handleComposeDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) {
      return;
    }
    holdFired.current = false;
    clearComposeHold();
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      holdFired.current = true;
      handleCompose("camera");
    }, 450);
  };

  return (
    <nav
      inert={hidden}
      aria-hidden={hidden || undefined}
      aria-label="Primary"
      className={cn(
        "pointer-events-none inset-x-0 bottom-0 z-50 px-2 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:px-3",
        sidebar ? "absolute xl:hidden" : "fixed lg:hidden"
      )}
    >
      {sidebar ? (
        <motion.div
          animate={{ opacity: closing ? 0 : 1 }}
          transition={{ duration: reduceMotion ? 0.1 : 0.24 }}
          aria-hidden
          className="community-dock-backdrop absolute inset-x-0 -top-10 bottom-0"
        />
      ) : null}
      {/* Slides fully below the fold on scroll-down and back on scroll-up. The
          nav stays fixed so nothing reflows; only the inner dock travels, and it
          is visible by default - motion reacts to scrolling, it never gates the
          dock's existence. */}
      <motion.div
        animate={
          reduceMotion
            ? { opacity: hidden ? 0 : 1 }
            : {
                opacity: hidden ? 0 : 1,
                scale: sidebar && hidden ? 0.96 : 1,
                y: hidden ? hiddenY : 0,
              }
        }
        className="pointer-events-none relative origin-bottom"
        initial={
          sidebar
            ? {
                opacity: 0,
                scale: reduceMotion ? 1 : 0.96,
                y: reduceMotion ? 0 : 28,
              }
            : false
        }
        transition={{
          duration: reduceMotion ? 0.1 : 0.24,
          ease: closing ? [1, 0, 0.68, 0.28] : [0.32, 0.72, 0, 1],
        }}
      >
        <div className="panel-3d pointer-events-auto mx-auto flex w-fit items-center gap-0 rounded-2xl p-1 min-[360px]:gap-1.5">
          <div className="flex items-center gap-0 min-[360px]:gap-0.5">
            {LEFT_ITEMS.map(renderTab)}
          </div>

          {/* The compose action is deliberately larger than the 40px tab
              squares and breaks the pill's edges. -my-1.5 makes its effective
              height equal the tabs', so the bar keeps its own height while the
              circle pokes ~1px past the border for the proud, floating look. */}
          <button
            aria-label="Create Post"
            className="follow-btn-3d -my-1.5 flex size-13 shrink-0 items-center justify-center"
            onClick={(event) => {
              // A pointer hold can still dispatch a click on release. Keyboard clicks have no detail.
              if (holdFired.current && event.detail > 0) {
                holdFired.current = false;
                return;
              }
              handleCompose("post");
            }}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={handleComposeDown}
            onPointerCancel={clearComposeHold}
            onPointerLeave={clearComposeHold}
            onPointerUp={clearComposeHold}
            title="Tap to write a post, hold to open the camera"
            type="button"
          >
            <FilledPlus className="size-6" />
          </button>

          <div className="flex items-center gap-0 min-[360px]:gap-0.5">
            {RIGHT_ITEMS.map(renderTab)}
          </div>
        </div>
      </motion.div>
    </nav>
  );
};

export default MobileBottomNav;
