"use client";

import type { ComponentProps, ReactNode } from "react";

import CommunityFeed from "./community-feed";
import CommunityHeader from "./community-header";
import type { CommunityHeaderMotion } from "./community-hero";
import { CommunityPostsShell } from "./community-posts-shell";
import type { CommunityNavigationProps } from "./community-posts-shell";

type CommunityPostsWorkspaceProps = Omit<
  ComponentProps<typeof CommunityHeader>,
  keyof CommunityHeaderMotion
> &
  CommunityNavigationProps & {
    children?: ReactNode;
    mobileTopBar?: ReactNode;
  };

export default function CommunityPostsWorkspace({
  community,
  children,
  mobileTopBar,
  canReadContent = true,
  navigationOpen,
  navigationModalOpen,
  onOpenNavigation,
  navigationTriggerRef,
  ...headerProps
}: CommunityPostsWorkspaceProps) {
  return (
    <CommunityPostsShell
      mobileTopBar={mobileTopBar}
      name={community.name}
      handle={`a/${community.slug}`}
      accentColor={community.accentColor}
      navigationOpen={navigationOpen}
      navigationModalOpen={navigationModalOpen}
      onOpenNavigation={onOpenNavigation}
      navigationTriggerRef={navigationTriggerRef}
      renderHeader={(motion) => (
        <CommunityHeader
          community={community}
          canReadContent={canReadContent}
          {...headerProps}
          {...motion}
        />
      )}
    >
      {(scrollRef) =>
        children ??
        (canReadContent ? (
          <CommunityFeed
            rules={community.rules}
            slug={community.slug}
            scrollRef={scrollRef}
          />
        ) : null)
      }
    </CommunityPostsShell>
  );
}
