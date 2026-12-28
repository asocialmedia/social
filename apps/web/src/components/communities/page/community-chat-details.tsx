"use client";
import type { CommunityData } from "@asm/db";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@asm/ui/shadui/tabs";
import {
  ChevronRight,
  LockKeyhole,
  Pin,
  UserRoundCheck,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode, Ref } from "react";

import { DetailsBanner, RowIcon } from "@/components/messages/details-surface";

import CommunityAvatar from "../card/community-avatar";
import CommunityJoinRequests from "./community-join-requests";

const row =
  "pill-3d-hover flex min-h-13 w-full items-center gap-3 px-2.5 py-2 text-left text-sm font-medium";
function RowLabel({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <RowIcon icon={icon} />
      <span className="min-w-0 flex-1">{children}</span>
      <ChevronRight
        aria-hidden
        className="text-muted-foreground size-4 shrink-0"
      />
    </>
  );
}

export function CommunityChatDetails({
  community,
  canReviewRequests,
  closeRef,
  channelName,
  topic,
  thread,
  onClose,
  onPins,
  onPrivateThread,
  management,
  children,
}: {
  community: CommunityData;
  canReviewRequests?: boolean;
  closeRef: Ref<HTMLButtonElement>;
  channelName: string;
  topic?: string | null;
  thread: boolean;
  onClose: () => void;
  onPins: () => void;
  onPrivateThread?: () => void;
  management: ReactNode;
  children: ReactNode;
}) {
  const details = (
    <div className="grid gap-3">
      {topic && (
        <p className="text-muted-foreground px-2 text-sm wrap-anywhere whitespace-pre-wrap">
          {topic}
        </p>
      )}
      <div className="surface-3d divide-border/60 divide-y overflow-hidden rounded-2xl!">
        <Link className={row} href={`/a/${community.slug}`}>
          <RowLabel icon={<Users className="size-4" />}>
            View community
            <span className="text-muted-foreground block truncate text-xs">
              {community.name}
            </span>
          </RowLabel>
        </Link>
        {canReviewRequests && (
          <CommunityJoinRequests
            slug={community.slug}
            openOnLink={false}
            trigger={
              <button className={row} type="button">
                <RowLabel icon={<UserRoundCheck className="size-4" />}>
                  Join requests
                </RowLabel>
              </button>
            }
          />
        )}
        <button className={row} onClick={onPins} type="button">
          <RowLabel icon={<Pin className="size-4" />}>Pinned messages</RowLabel>
        </button>
        {onPrivateThread && (
          <button className={row} onClick={onPrivateThread} type="button">
            <RowLabel icon={<LockKeyhole className="size-4" />}>
              Start a private thread
            </RowLabel>
          </button>
        )}
      </div>
      {children}
    </div>
  );
  return (
    <div className="hide-native-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
      <div className="relative">
        <DetailsBanner
          bannerUrl={community.bannerUrl}
          avatarUrl={community.avatarUrl}
        />
        <button
          className="icon-btn-3d absolute top-2.5 right-2.5 z-10 grid size-8 place-items-center rounded-full"
          aria-label="Close details"
          ref={closeRef}
          type="button"
          onClick={onClose}
        >
          <X className="size-4" />
        </button>
        <div className="relative -mt-12 flex min-w-0 items-center gap-3 px-2.5 pb-3">
          <CommunityAvatar
            name={community.name}
            slug={community.slug}
            accentColor={community.accentColor}
            avatarUrl={community.avatarUrl}
            className="size-20 rounded-3xl!"
            size={80}
          />
          <div className="min-w-0 flex-1">
            <h2
              className="line-clamp-2 text-lg leading-tight font-semibold tracking-tight wrap-anywhere"
              title={channelName}
            >
              {thread ? "" : "# "}
              {channelName}
            </h2>
            <p className="text-muted-foreground mt-1 truncate text-xs">
              a/{community.slug}
            </p>
          </div>
        </div>
      </div>
      <div className="px-2.5">
        {management ? (
          <Tabs defaultValue="details">
            <TabsList
              appearance="raised"
              aria-label="Channel settings"
              className="grid h-auto min-h-11 w-full grid-cols-2 rounded-2xl!"
            >
              <TabsTrigger
                appearance="raised"
                className="min-h-11 rounded-xl text-sm"
                value="details"
              >
                Details
              </TabsTrigger>
              <TabsTrigger
                appearance="raised"
                className="min-h-11 rounded-xl text-sm"
                value="manage"
              >
                Manage
              </TabsTrigger>
            </TabsList>
            <TabsContent className="mt-4" value="details">
              {details}
            </TabsContent>
            <TabsContent
              forceMount
              className="mt-4 data-[state=inactive]:hidden"
              value="manage"
            >
              {management}
            </TabsContent>
          </Tabs>
        ) : (
          details
        )}
      </div>
    </div>
  );
}
