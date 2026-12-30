"use client";

import { Button } from "@asm/ui/shadui/button";
import { ArrowLeft, Hash, MoreHorizontal, PanelLeft } from "lucide-react";
import Link from "next/link";
import type { Ref } from "react";

import { navigateCommunityChat } from "@/lib/communities/chat-navigation";

import CommunityAvatar from "../card/community-avatar";
import { COMMUNITY_NAVIGATION_ID } from "./community-workspace-navigation";

interface Props {
  accentColor: string;
  avatarUrl: string | null;
  browseButtonRef: Ref<HTMLButtonElement>;
  channelId: string;
  channelName: string;
  channelsOpen: boolean;
  communityName: string;
  onTools: () => void;
  toolsOpen: boolean;
  onBrowse: () => void;
  reconnecting: boolean;
  slug: string;
  thread: boolean;
}

export default function CommunityConversationHeader({
  browseButtonRef,
  ...props
}: Props) {
  return (
    <header
      className="bg-background border-border/60 flex min-h-16 shrink-0 items-center gap-2 border-b px-3 py-2 sm:px-4"
      data-community-chat-header
    >
      {props.thread ? (
        <Button
          asChild
          className="icon-btn-3d size-11 shrink-0 rounded-full max-xl:size-9"
          size="icon"
          variant="ghost"
        >
          <Link
            aria-label="Back to channel"
            href={`/a/${props.slug}/chat/${props.channelId}`}
            prefetch={false}
            onNavigate={(event) => {
              event.preventDefault();
              navigateCommunityChat(`/a/${props.slug}/chat/${props.channelId}`);
            }}
          >
            <ArrowLeft className="size-[18px]" />
          </Link>
        </Button>
      ) : null}
      <h1 className="sr-only">
        {props.communityName} · {props.thread ? "Thread" : "Chat"} ·{" "}
        {props.channelName}
      </h1>
      <Button
        aria-expanded={props.channelsOpen}
        aria-controls={COMMUNITY_NAVIGATION_ID}
        aria-label="Toggle community sidebar"
        className="icon-btn-inset size-9 shrink-0 rounded-full xl:hidden"
        size="icon"
        variant="ghost"
        onClick={props.onBrowse}
        ref={browseButtonRef}
        type="button"
      >
        <PanelLeft />
      </Button>
      <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-1">
        <CommunityAvatar
          accentColor={props.accentColor}
          avatarUrl={props.avatarUrl}
          className={
            props.thread
              ? "size-8 shrink-0 max-[360px]:hidden xl:hidden"
              : "size-8 shrink-0 xl:hidden"
          }
          name={props.communityName}
          slug={props.slug}
        />
        <Hash
          aria-hidden
          className="text-muted-foreground hidden size-5 xl:block"
        />
        <span className="min-w-0 flex-1">
          <span className="text-foreground block truncate text-[15px] font-bold xl:hidden">
            {props.communityName}
          </span>
          <span
            className="text-muted-foreground xl:text-foreground flex items-center gap-1 text-xs xl:text-base xl:font-semibold"
            title={props.channelName}
          >
            <span
              className={
                props.thread
                  ? "line-clamp-2 break-words xl:line-clamp-1"
                  : "truncate"
              }
            >
              {props.reconnecting ? "Reconnecting…" : props.channelName}
            </span>
          </span>
        </span>
      </div>

      <Button
        aria-label="Conversation details and tools"
        aria-expanded={props.toolsOpen}
        aria-controls="community-chat-details"
        onClick={props.onTools}
        className="icon-btn-inset size-11 shrink-0 rounded-full max-xl:size-9"
        size="icon"
        type="button"
        variant="ghost"
      >
        <MoreHorizontal className="size-5" />
      </Button>
    </header>
  );
}
