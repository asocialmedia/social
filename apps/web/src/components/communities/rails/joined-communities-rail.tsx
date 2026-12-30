"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useSession } from "@/app/(main)/session-provider";
import { communityChatUiEnabled } from "@/lib/communities/chat-features";
import { isCommunityPath } from "@/lib/communities/chat-navigation";
import {
  useCommunityChatInboxQuery,
  useJoinedCommunitiesQuery,
} from "@/lib/communities/client";
import { cn } from "@/lib/utils";

import CommunityAvatar from "../card/community-avatar";

// Joined communities, nested under the Communities entry so the nav reads as
// one tree. The container is indented and each row carries the community's own
// mark (the same rounded-xl avatar shape as the rest of the app, edged in the
// community accent) with its a/<slug> address beside it. Rows reuse the parent
// nav's pill geometry and hover, so the two levels stay one system. Renders
// nothing until the viewer joins one.
export function JoinedCommunitiesRail({
  onNavigate,
}: {
  onNavigate?: () => void;
}) {
  const { user } = useSession();
  const pathname = usePathname();
  const query = useJoinedCommunitiesQuery(Boolean(user));
  const inboxQuery = useCommunityChatInboxQuery(
    user?.id,
    Boolean(user) && communityChatUiEnabled
  );
  const unreadIds = new Set(
    (inboxQuery.data?.communities ?? [])
      .filter((entry) => entry.hasUnread)
      .map((entry) => entry.community.id)
  );
  const joined = query.data?.joined ?? [];

  if (!user || joined.length === 0) {
    return null;
  }

  return (
    <div className="mt-0.5 mb-1 flex flex-col gap-0.5 pl-4">
      {joined.slice(0, 8).map((community) => {
        const href = `/a/${community.slug}`;
        const isActive = isCommunityPath(pathname, community.slug);
        const hasUnread = unreadIds.has(community.id);
        return (
          <Link
            prefetch={false}
            onNavigate={onNavigate}
            aria-current={isActive ? "location" : undefined}
            className={cn(
              "group flex w-full items-center gap-2.5 rounded-2xl border border-transparent px-3 py-1.5 text-sm transition-all duration-200 ease-out",
              isActive
                ? "pill-nav-active"
                : "pill-3d-hover text-muted-foreground hover:text-foreground"
            )}
            href={href}
            key={community.id}
          >
            <CommunityAvatar
              accentColor={community.accentColor}
              avatarUrl={community.avatarUrl}
              className="size-8"
              name={community.name}
              slug={community.slug}
            />
            <span className="min-w-0 flex-1 truncate">
              <span className="opacity-80">a/</span>
              {community.slug}
            </span>
            {hasUnread ? (
              <>
                <span
                  aria-hidden="true"
                  className="unread-dot-3d size-2.5 shrink-0"
                />
                <span className="sr-only">Unread chat messages</span>
              </>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
