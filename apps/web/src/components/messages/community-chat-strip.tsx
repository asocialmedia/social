"use client";

import { useCommunityImage } from "@asm/ui/hooks/use-community-image";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@asm/ui/shadui/hover-card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@asm/ui/shadui/popover";
import { MessageCircle, RotateCw, Users } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import CommunityAvatar from "@/components/communities/card/community-avatar";
import { useMediaQuery } from "@/hooks/use-media-query";
import { communityChatUiEnabled } from "@/lib/communities/chat-features";
import { useCommunityChatInboxQuery } from "@/lib/communities/client";
import type { CommunityChatInboxEntry } from "@/lib/communities/client";

const triggerClassName =
  "hover:bg-muted/70 focus-visible:ring-ring relative flex size-11 shrink-0 items-center justify-center rounded-xl outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-offset-2 motion-reduce:transition-none";

export function CommunityChatStrip() {
  const { user } = useSession();
  const hoverCapable = useMediaQuery("(hover: hover) and (pointer: fine)");
  const query = useCommunityChatInboxQuery(user?.id, communityChatUiEnabled);
  if (!communityChatUiEnabled || !user) {
    return null;
  }
  function renderCommunities() {
    if (query.isPending) {
      return (
        <output
          aria-label="Loading your communities"
          className="flex flex-col gap-2"
        >
          {[0, 1, 2].map((id) => (
            <div
              className="bg-muted size-11 animate-pulse rounded-xl motion-reduce:animate-none"
              key={id}
            />
          ))}
        </output>
      );
    }
    if (query.isError) {
      return (
        <button
          aria-label="Couldn't load community chats. Retry"
          className={triggerClassName}
          disabled={query.isFetching}
          onClick={async () => {
            await query.refetch();
          }}
          title="Couldn't load community chats. Retry"
          type="button"
        >
          <RotateCw
            aria-hidden="true"
            className="text-muted-foreground size-5"
          />
        </button>
      );
    }
    if (!query.data?.communities.length) {
      return (
        <Link
          aria-label="No joined communities. Browse communities"
          className={triggerClassName}
          href="/communities"
          prefetch={false}
          title="Find a community"
        >
          <Users aria-hidden="true" className="text-muted-foreground size-5" />
        </Link>
      );
    }
    return query.data.communities.map((entry) => (
      <CommunityChatShortcut
        entry={entry}
        hoverCapable={hoverCapable}
        key={entry.community.id}
      />
    ));
  }
  return (
    <nav
      aria-label="Community chats"
      className="border-border/60 flex w-16 shrink-0 flex-col border-r bg-[hsl(var(--background))]"
    >
      <div className="hide-native-scrollbar flex min-h-0 flex-1 flex-col items-center gap-2 overflow-x-hidden overflow-y-auto overscroll-contain pt-3 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-4">
        {renderCommunities()}
      </div>
    </nav>
  );
}

export function CommunityChatShortcut({
  entry,
  hoverCapable = false,
}: {
  entry: CommunityChatInboxEntry;
  hoverCapable?: boolean;
}) {
  const { community, hasUnread } = entry;
  const banner = useCommunityImage(community.bannerUrl);
  const [open, setOpen] = useState(false);
  const label = `${community.name}${hasUnread ? ", unread messages" : ""}`;
  const chatHref = `/a/${community.slug}/chat`;
  const mark = (
    <>
      <CommunityAvatar
        accentColor={community.accentColor}
        avatarUrl={community.avatarUrl}
        className="size-10"
        name={community.name}
        slug={community.slug}
      />
      {hasUnread ? (
        <span
          aria-hidden="true"
          className="unread-dot-3d absolute top-0.5 right-0.5 size-2.5"
        />
      ) : null}
    </>
  );
  const preview = (
    <>
      <Link
        href={`/a/${community.slug}`}
        prefetch={false}
        onClick={() => setOpen(false)}
        className="grid min-w-0 gap-2.5 p-3"
      >
        {community.bannerUrl && !banner.failed && (
          <Image
            alt=""
            width={300}
            height={64}
            src={community.bannerUrl}
            onError={banner.handleError}
            unoptimized
            className="h-16 w-full rounded-xl object-cover"
          />
        )}
        <div className="flex min-w-0 items-center gap-2.5">
          <CommunityAvatar
            accentColor={community.accentColor}
            avatarUrl={community.avatarUrl}
            className="size-10"
            name={community.name}
            slug={community.slug}
          />
          <div className="min-w-0 flex-1">
            <strong className="block truncate text-base">
              {community.name}
            </strong>
            <p className="text-muted-foreground truncate text-xs">
              a/{community.slug}
              {community.type === "PRIVATE" ? " · Private" : ""}
            </p>
          </div>
          {community.mature && (
            <span className="chip-3d px-2 text-xs">18+</span>
          )}
        </div>
        {community.description && (
          <p className="line-clamp-3 text-[13px] leading-[18px] wrap-anywhere">
            {community.description}
          </p>
        )}
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <Users size={14} />
          {community._count.members.toLocaleString()}{" "}
          {community._count.members === 1 ? "member" : "members"} ·{" "}
          {community._count.posts.toLocaleString()}{" "}
          {community._count.posts === 1 ? "post" : "posts"}
        </p>
      </Link>
      <div className="bg-popover sticky bottom-0 px-3 pb-3">
        <Link
          className="btn-3d flex min-h-11 items-center justify-center gap-2 rounded-xl! text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
          href={chatHref}
          onClick={() => setOpen(false)}
          prefetch={false}
        >
          <MessageCircle aria-hidden="true" className="size-4" />
          Open community chat
        </Link>
        {hasUnread ? (
          <p className="text-muted-foreground mt-2 text-center text-xs">
            Unread messages
          </p>
        ) : null}
      </div>
    </>
  );
  const previewClassName =
    "max-h-[calc(100dvh-1.5rem)] w-[min(20rem,calc(100vw-5rem))] hide-native-scrollbar overflow-y-auto rounded-2xl! p-0";

  // Fine pointers retain one-click chat navigation; touch gets a deliberate
  // preview with an explicit action, since hover has no touch equivalent.
  return hoverCapable ? (
    <HoverCard
      closeDelay={150}
      onOpenChange={setOpen}
      open={open}
      openDelay={250}
    >
      <HoverCardTrigger asChild>
        <Link
          aria-label={label}
          className={triggerClassName}
          href={chatHref}
          prefetch={false}
        >
          {mark}
        </Link>
      </HoverCardTrigger>
      <HoverCardContent
        align="start"
        className={previewClassName}
        collisionPadding={12}
        side="right"
        sideOffset={8}
      >
        {preview}
      </HoverCardContent>
    </HoverCard>
  ) : (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button aria-label={label} className={triggerClassName} type="button">
          {mark}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={`${community.name} community preview`}
        className={previewClassName}
        collisionPadding={12}
        side="right"
        sideOffset={8}
      >
        {preview}
      </PopoverContent>
    </Popover>
  );
}
