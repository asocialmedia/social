"use client";

import type { ComponentProps, ReactNode } from "react";

import CommunityFeed from "./community-feed";
import CommunityHeader from "./community-header";
import type { CommunityHeaderMotion } from "./community-hero";
import { CommunityPostsShell } from "./community-posts-shell";
import type { CommunityNavigationProps } from "./community-posts-shell";
import { CommunityRules } from "./community-rules";

type CommunityPostsWorkspaceProps = Omit<
  ComponentProps<typeof CommunityHeader>,
  keyof CommunityHeaderMotion
> &
  CommunityNavigationProps & {
    children?: ReactNode;
  };

export default function CommunityPostsWorkspace({
  community,
  children,
  canReadContent = true,
  navigationOpen,
  navigationModalOpen,
  onOpenNavigation,
  navigationTriggerRef,
  ...headerProps
}: CommunityPostsWorkspaceProps) {
  return (
    <CommunityPostsShell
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
          <>
            {community.rules?.length ? (
              <details className="mx-4 mb-2 xl:hidden">
                <summary className="cursor-pointer py-2 text-sm font-semibold">
                  Community rules ({community.rules.length})
                </summary>
                <CommunityRules rules={community.rules} />
              </details>
            ) : null}
            <CommunityFeed slug={community.slug} scrollRef={scrollRef} />
          </>
        ) : null)
      }
    </CommunityPostsShell>
  );
}
