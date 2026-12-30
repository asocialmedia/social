"use client";

import type {
  GroupedNotificationData,
  NotificationData,
  NotificationType,
} from "@asm/db";
import {
  chatNotificationPath,
  postNotificationPath,
  safetyNotificationPath,
  presentNotification,
  notificationPreview,
  previewImagePath,
  mediaLabel,
} from "@asm/notifications/shared";
import type {
  NotificationIssuer,
  NotificationPreview,
  NotificationIconName,
} from "@asm/notifications/shared";
import { notificationGlyphs } from "@asm/ui/lib/notification-glyphs";
import { Play, LockKeyhole } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import { CommunityRequestNotificationActions } from "@/components/communities/page/community-join-requests";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { profilePath } from "@/lib/users/profile-path";
import { cn, formatRelativeDate } from "@/lib/utils";

import { useDenPreview } from "./den-previews";

interface NotificationProps {
  notification: (NotificationData | GroupedNotificationData) & {
    type: NotificationType;
  };
}

function notificationHref(row: NotificationProps["notification"]) {
  switch (row.type) {
    case "COMMUNITY_JOIN_APPROVED":
    case "COMMUNITY_JOIN_DECLINED":
    case "COMMUNITY_JOIN_REQUEST": {
      return row.community
        ? `/a/${encodeURIComponent(row.community.slug)}${row.type === "COMMUNITY_JOIN_REQUEST" ? "?requests=1" : ""}`
        : "/communities";
    }
    case "COMMUNITY_CHAT": {
      return chatNotificationPath(row);
    }
    case "DEN_MESSAGE": {
      const id = row.conversation?.id ?? row.conversationId;
      return id ? `/messages?c=${encodeURIComponent(id)}` : "/messages";
    }
    case "DEN_MEMBERSHIP_ENDED": {
      return "/notifications";
    }
    case "FOLLOW": {
      return profilePath(row.issuer.username);
    }
    case "MODERATION": {
      return row.postId || row.post
        ? postNotificationPath(row)
        : safetyNotificationPath(row.safetyCaseId);
    }
    default: {
      return postNotificationPath(row);
    }
  }
}

function ActivityBadge({
  badge,
  icon,
}: {
  badge: { from: string; to: string };
  icon: NotificationIconName;
}) {
  return (
    <span
      aria-hidden="true"
      className="absolute -right-1 -bottom-1 z-20 grid size-[22px] place-items-center rounded-full text-white shadow-[inset_0_0_0_1px_#ffffff44,inset_0_1px_2px_#ffffff66,0_1px_3px_#0003] ring-2 ring-[hsl(var(--background-alt))]"
      style={{ backgroundImage: `linear-gradient(${badge.from}, ${badge.to})` }}
    >
      <svg viewBox="0 0 24 24" className="size-3.5">
        <path
          fill="currentColor"
          fillRule="evenodd"
          d={notificationGlyphs[icon]}
        />
      </svg>
    </span>
  );
}

function NotificationAvatars({
  badge,
  icon,
  issuers,
  type,
}: {
  badge: { from: string; to: string };
  icon: NotificationIconName;
  issuers: NotificationIssuer[];
  type: NotificationType;
}) {
  if (type !== "AMPLIFY" || issuers.length <= 1) {
    const [singleIssuer] = issuers;
    return (
      <div className="relative shrink-0">
        <UserAvatar
          avatarUrl={singleIssuer?.avatarUrl}
          className="size-11 @lg:size-12"
        />
        <ActivityBadge badge={badge} icon={icon} />
      </div>
    );
  }

  // Multi-avatar display: show up to 3 avatars directly; if > 3, show 2 avatars plus "+ N" pill
  const visibleIssuers = issuers.length <= 3 ? issuers : issuers.slice(0, 2);
  const remainingCount = issuers.length - visibleIssuers.length;

  return (
    <div className="relative flex shrink-0 items-center pr-1">
      <div className="flex items-center -space-x-4">
        {visibleIssuers.map((issuer, idx) => (
          <div
            className="ring-background relative rounded-full ring-2"
            key={issuer.id}
            style={{ zIndex: visibleIssuers.length - idx + 1 }}
          >
            <UserAvatar avatarUrl={issuer.avatarUrl} className="h-9 w-9" />
          </div>
        ))}
        {remainingCount > 0 ? (
          <div
            className="border-border/80 bg-muted/90 text-foreground ring-background relative z-0 flex h-9 w-9 items-center justify-center rounded-full border text-xs font-semibold shadow-sm ring-2"
            title={`+${remainingCount} others`}
          >
            +{remainingCount}
          </div>
        ) : null}
      </div>
      <ActivityBadge badge={badge} icon={icon} />
    </div>
  );
}

function PreviewTile({
  media,
}: {
  media: NonNullable<NotificationPreview["media"]>;
}) {
  const src = previewImagePath(media);
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return null;
  }
  return (
    <span className="surface-3d relative block size-14 shrink-0 overflow-hidden rounded-xl! @sm:size-[68px] @lg:h-[76px] @lg:w-[108px]">
      <Image
        src={src}
        alt={media.alt ?? ""}
        fill
        unoptimized
        onError={() => setFailed(true)}
        className="object-cover"
      />
      <span className="absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_#0002,inset_0_2px_1px_#fff4]" />
      {media.type === "VIDEO" && (
        <span className="absolute inset-0 grid place-items-center bg-black/10">
          <span className="grid size-7 place-items-center rounded-full bg-black/55 ring-1 ring-white/40 backdrop-blur-sm">
            <Play className="ml-0.5 size-3.5 fill-white text-white" />
          </span>
        </span>
      )}
      {media.count > 1 && (
        <span className="absolute right-1 bottom-1 rounded-md bg-black/70 px-1.5 text-xs font-bold text-white">
          +{media.count - 1}
        </span>
      )}
    </span>
  );
}

export default function Notification({ notification }: NotificationProps) {
  const localMessage = useDenPreview(notification);
  const issuers =
    "issuers" in notification && notification.issuers?.length
      ? notification.issuers
      : [notification.issuer];
  const { headline, badge, icon } = presentNotification(notification, issuers);
  const preview = notificationPreview(notification);
  const media = preview?.media;
  const den = notification.type === "DEN_MESSAGE";
  const quote =
    den ||
    notification.type === "COMMUNITY_CHAT" ||
    notification.type === "COMMENT" ||
    notification.type === "REPLY";
  const text = den ? localMessage : preview?.text;
  const unread = !notification.read;
  return (
    <div
      className={cn("@container", unread && "bg-[hsl(var(--primary)/0.055)]")}
    >
      <Link
        href={notificationHref(notification)}
        prefetch={false}
        className="group hover:bg-muted/60 focus-visible:outline-primary flex min-w-0 items-start gap-3.5 px-4 py-4 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 @lg:gap-5 @lg:px-6 @lg:py-5"
      >
        <NotificationAvatars
          badge={badge}
          icon={icon}
          issuers={issuers}
          type={notification.type}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <p className="text-muted-foreground min-w-0 flex-1 text-sm leading-5 [overflow-wrap:anywhere] @lg:text-[15px] @lg:leading-[22px]">
              {headline.map((segment, index) => (
                <span
                  key={index}
                  className={
                    segment.emphasis === "name"
                      ? "text-foreground font-bold"
                      : undefined
                  }
                >
                  {segment.text}
                </span>
              ))}
            </p>
            <time
              dateTime={new Date(notification.createdAt).toISOString()}
              className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs leading-5 tabular-nums"
            >
              {unread && (
                <>
                  <span className="size-1.5 rounded-full bg-[#ff8400]" />
                  <span className="sr-only">Unread</span>
                </>
              )}
              {formatRelativeDate(notification.createdAt)}
            </time>
          </div>
          {(text || media) && (
            <div
              className={cn("mt-1.5 min-w-0", quote && "border-l-2 pl-2.5")}
              style={quote ? { borderColor: badge.from } : undefined}
            >
              {text && (
                <p
                  dir="auto"
                  className="text-foreground/90 line-clamp-2 text-sm leading-5 [overflow-wrap:anywhere] @lg:line-clamp-3 @lg:text-[15px] @lg:leading-[22px]"
                >
                  {text}
                </p>
              )}
              {media && (
                <span className="text-muted-foreground mt-1 block text-xs font-medium">
                  {mediaLabel(media)}
                </span>
              )}
            </div>
          )}
          {den && !text && (
            <span className="text-muted-foreground mt-1.5 flex items-center gap-1.5 text-xs">
              <LockKeyhole className="size-3" />
              Open encrypted chat
            </span>
          )}
        </div>
        {media && <PreviewTile key={media.id} media={media} />}
      </Link>
      {notification.type === "COMMUNITY_JOIN_REQUEST" &&
        notification.community &&
        notification.membershipRequestId && (
          <CommunityRequestNotificationActions
            slug={notification.community.slug}
            requestId={notification.membershipRequestId}
          />
        )}
    </div>
  );
}
