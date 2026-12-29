"use client";

import { Button } from "@asm/ui/shadui/button";
import { Skeleton } from "@asm/ui/shadui/skeleton";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Hash, Megaphone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useSession } from "@/app/(main)/session-provider";
import { LinkStatusHint } from "@/components/layouts/feedback/link-status-hint";
import {
  cacheCommunityChatChannel,
  communityChatChannelsQuery,
} from "@/lib/communities/chat-channels-query";

import CommunityChannelListHeader from "./community-channel-list-header";
import {
  communityNavigationChatIconClassName,
  communityNavigationRowClassName,
} from "./community-workspace-navigation";

export default function CommunityChannelShortcuts({
  channelId,
  slug,
}: {
  channelId?: string;
  slug: string;
}) {
  const { user } = useSession();
  const router = useRouter();
  const queryClient = useQueryClient();
  const query = communityChatChannelsQuery(slug, user?.id);
  const { data, isPending, isError, refetch } = useQuery(query);
  const channels = data?.channels ?? [];
  return (
    <div className="hide-native-scrollbar min-h-0 flex-1 overflow-y-auto pb-3">
      <CommunityChannelListHeader
        count={data?.channels.length}
        onCreated={
          data?.permissions.canManage
            ? async (channel) => {
                await cacheCommunityChatChannel(
                  queryClient,
                  query.queryKey,
                  channel
                );
                router.push(`/a/${slug}/chat/${channel.id}`, { scroll: false });
              }
            : undefined
        }
        slug={slug}
      />
      <div className="px-2">
        {isPending ? (
          <output aria-label="Loading channels" className="block space-y-2">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </output>
        ) : null}
        {isError ? (
          <div className="space-y-2 px-2">
            <p className="text-muted-foreground text-sm">
              Couldn’t load channels.
            </p>
            <Button
              className="min-h-11"
              variant="premium-neutral"
              onClick={() => refetch()}
            >
              Try again
            </Button>
          </div>
        ) : null}
        {data && channels.length === 0 ? (
          <p className="text-muted-foreground px-2 text-sm">
            No channels are available.
          </p>
        ) : null}
        {channels.map((channel) => {
          const active = channel.id === channelId;
          const href = `/a/${slug}/chat/${channel.id}`;
          const Icon =
            channel.channelType === "ANNOUNCEMENT" ? Megaphone : Hash;
          return (
            <Link
              aria-current={active ? "page" : undefined}
              key={channel.id}
              href={href}
              scroll={false}
              className={communityNavigationRowClassName(active)}
            >
              <Icon
                aria-hidden="true"
                className={communityNavigationChatIconClassName(active)}
              />
              <span className="min-w-0 flex-1 truncate">{channel.name}</span>
              <LinkStatusHint active={active} href={href} />
              {channel.hasUnread && !active ? (
                <>
                  <span
                    aria-hidden="true"
                    className="unread-dot-3d size-2.5 shrink-0"
                  />
                  <span className="sr-only">Unread messages</span>
                </>
              ) : null}
              {channel.channelType === "ANNOUNCEMENT" ? (
                <span className="chip-3d shrink-0 px-1.5 py-0.5 text-[10px] font-medium">
                  Staff
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
