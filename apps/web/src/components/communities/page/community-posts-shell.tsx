"use client";

import {
  useMotionValue,
  useReducedMotion,
  animate,
  motion,
  useTransform,
} from "motion/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode, Ref, RefObject } from "react";

import { FeedScrollbar } from "@/components/layouts/feed/feed-scrollbar";
import { CollapsibleTopBar } from "@/components/layouts/shell/collapsible-top-bar";
import { useCommunityHeaderIdentity } from "@/hooks/use-community-header-identity";
import { attachCommunityHeaderSnap } from "@/lib/communities/header-snap";
import { communityHeaderFrame } from "@/lib/communities/header-transform";
import { cn } from "@/lib/utils";

import type { CommunityHeaderMotion } from "./community-hero";
import CommunitySectionNav from "./community-section-nav";

export interface CommunityNavigationProps {
  navigationOpen?: boolean;
  navigationModalOpen?: boolean;
  onOpenNavigation?: () => void;
  navigationTriggerRef?: Ref<HTMLButtonElement>;
}

interface CommunityPostsShellProps extends CommunityNavigationProps {
  name: string;
  handle: string;
  accentColor: string;
  backLink?: ReactNode;
  mobileTopBar?: ReactNode;
  renderHeader: (motion: CommunityHeaderMotion) => ReactNode;
  children: (scrollRef: RefObject<HTMLDivElement | null>) => ReactNode;
}

export function CommunityPostsShell({
  name,
  handle,
  accentColor,
  backLink,
  mobileTopBar,
  renderHeader,
  children,
  navigationOpen,
  navigationModalOpen,
  onOpenNavigation,
  navigationTriggerRef,
}: CommunityPostsShellProps) {
  const hasTopBar = Boolean(mobileTopBar);
  const [hideTopBar, setHideTopBar] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const destinationRef = useRef<HTMLDivElement>(null);
  const getBoundary = useCallback(() => layerRef.current, []);
  const reducedMotion = useReducedMotion();
  const headerHeight = useMotionValue(0);
  const progress = useMotionValue(0);
  const layoutCompact = useMotionValue(0);
  // Commit header clearance before paint; animated transforms use Motion's frame loop.
  const [headerLayout, setHeaderLayout] = useState({
    compact: false,
    height: 0,
  });
  const animationRef = useRef<{ stop: () => void } | null>(null);
  const frame = useTransform(() =>
    communityHeaderFrame(
      headerHeight.get(),
      progress.get(),
      layoutCompact.get()
    )
  );
  const layerY = useTransform(() => frame.get().layerY);
  const feedY = useTransform(() => frame.get().feedY);
  const {
    attachSource: avatarRef,
    attachTarget: avatarTargetRef,
    measure: measureAvatar,
    style: avatarStyle,
  } = useCommunityHeaderIdentity(progress, getBoundary, "avatar");
  const {
    attachSource: nameRef,
    attachTarget: nameTargetRef,
    measure: measureName,
    style: nameStyle,
  } = useCommunityHeaderIdentity(progress, getBoundary, "text");
  const {
    attachSource: slugRef,
    attachTarget: slugTargetRef,
    measure: measureSlug,
    style: slugStyle,
  } = useCommunityHeaderIdentity(progress, getBoundary, "text");
  const detailsOpacity = useTransform(progress, [0, 0.5], [1, 0]);
  // Collapsed header actions must leave both the hit area and the tab order.
  const detailsVisibility = useTransform(() =>
    detailsOpacity.get() > 0 ? "visible" : "hidden"
  );

  useEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport || navigationModalOpen) {
      return;
    }
    const detach = attachCommunityHeaderSnap({
      initialCompact: layoutCompact.get() === 1 || viewport.scrollTop > 2,
      interactionTarget: window,
      onTopBarHiddenChange: hasTopBar ? setHideTopBar : undefined,
      onCompactChange: (compact) => {
        const endpoint = Number(compact);
        if (layoutCompact.get() === endpoint) {
          return;
        }
        animationRef.current?.stop();
        layoutCompact.set(endpoint);
        setHeaderLayout((current) => ({ ...current, compact }));
        if (compact && viewport.scrollTop > 0) {
          viewport.scrollTo({
            behavior: "instant",
            top: Math.max(0, viewport.scrollTop - headerHeight.get()),
          });
        }
        if (reducedMotion) {
          progress.set(endpoint);
        } else {
          animationRef.current = animate(progress, endpoint, {
            damping: 44,
            mass: 0.7,
            stiffness: 500,
            type: "spring",
          });
        }
      },
      viewport,
    });
    return () => {
      detach();
      animationRef.current?.stop();
      progress.set(layoutCompact.get());
    };
  }, [
    headerHeight,
    layoutCompact,
    hasTopBar,
    navigationModalOpen,
    progress,
    reducedMotion,
  ]);

  useLayoutEffect(() => {
    const header = headerRef.current;
    const destination = destinationRef.current;
    if (!header || !destination) {
      return;
    }
    const measure = () => {
      // The compact identity occupies the last 48px of the expanded header.
      const height = Math.max(0, header.offsetHeight - 48);
      headerHeight.set(height);
      setHeaderLayout((current) =>
        current.height === height ? current : { ...current, height }
      );
      measureAvatar();
      measureName();
      measureSlug();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(destination);
    let active = true;
    const measureFonts = async () => {
      await document.fonts.ready;
      if (active) {
        measure();
      }
    };
    void measureFonts();
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [headerHeight, measureAvatar, measureName, measureSlug]);

  const posts = (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        className={cn(
          "pointer-events-none inset-x-0 top-0 z-20 shrink-0",
          headerLayout.height > 0 ? "absolute" : "relative"
        )}
      >
        <motion.div
          className="pointer-events-none relative bg-[hsl(var(--background-alt))]"
          ref={layerRef}
          style={{ y: layerY }}
        >
          <div ref={headerRef}>
            {renderHeader({
              avatarRef,
              avatarStyle,
              nameRef,
              nameStyle,
              slugRef,
              slugStyle,
              detailsStyle: {
                opacity: detailsOpacity,
                visibility: detailsVisibility,
              },
            })}
          </div>
          <div className="absolute inset-0 z-20">
            <CommunitySectionNav
              compact={headerLayout.compact}
              accentColor={accentColor}
              slug={handle}
              navigationOpen={navigationOpen}
              onOpenNavigation={onOpenNavigation}
              navigationTriggerRef={navigationTriggerRef}
              identity={
                <>
                  {backLink ? (
                    <div
                      className={cn(
                        "pointer-events-auto absolute left-3",
                        headerLayout.compact ? "bottom-1" : "top-2"
                      )}
                    >
                      {backLink}
                    </div>
                  ) : null}
                  <div
                    aria-hidden="true"
                    className={cn(
                      "invisible ml-12 flex h-12 min-w-0 flex-1 items-center gap-2 overflow-hidden",
                      !backLink && "xl:ml-0"
                    )}
                    ref={destinationRef}
                  >
                    <div className="size-7 shrink-0" ref={avatarTargetRef} />
                    <div
                      className="min-w-0 truncate text-sm font-bold"
                      ref={nameTargetRef}
                    >
                      {name}
                    </div>
                    <div
                      className="min-w-0 truncate text-xs"
                      ref={slugTargetRef}
                    >
                      {handle}
                    </div>
                  </div>
                </>
              }
            />
          </div>
        </motion.div>
      </div>
      <section
        aria-label={`${name} posts`}
        className="hide-native-scrollbar relative min-h-0 flex-1 [scroll-padding-top:48px] overflow-x-hidden overflow-y-auto overscroll-y-contain pb-24 [overflow-anchor:none] lg:pb-0"
        ref={scrollRef}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- This scroll region must support keyboard scrolling independently of the fixed page shell.
        tabIndex={0}
      >
        <div
          aria-hidden="true"
          style={{
            height:
              headerLayout.height > 0
                ? 48 + (headerLayout.compact ? 0 : headerLayout.height)
                : 0,
          }}
        />
        <motion.div className="min-h-[calc(100%_-_3rem)]" style={{ y: feedY }}>
          {children(scrollRef)}
        </motion.div>
      </section>
      <FeedScrollbar containerRef={scrollRef} />
    </div>
  );
  return (
    <>
      {mobileTopBar ? (
        <CollapsibleTopBar hidden={hideTopBar}>
          {mobileTopBar}
        </CollapsibleTopBar>
      ) : null}
      {posts}
    </>
  );
}
