"use client";

import { joinedAgoLabel } from "@asm/protocols/discovery";
import type {
  ExplorePerson,
  ExplorePersonSource,
} from "@asm/protocols/discovery";
import { Clock, Flame, MessageCircle, Users } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import type { ReactNode } from "react";

import UserAvatar from "@/components/layouts/user/user-avatar";
import UserBadge from "@/components/layouts/user/user-badge";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { MastodonIcon } from "@/components/protocols/mastodon-icon";
import { getAuraFlameClass } from "@/lib/aura/aura";
import { cn, formatNumber } from "@/lib/utils";
import { getSecureImageUrl } from "@/lib/utils/image-url";

import { PeopleFollowButton } from "./explore-people-follow-button";

export function PersonNetworkMark({ source }: { source: ExplorePersonSource }) {
  // asocialmedia is the home network, so its accounts carry no badge.
  if (source === "mastodon") {
    return <MastodonIcon />;
  }
  if (source !== "bluesky") {
    return null;
  }
  return (
    <span className="inline-flex shrink-0 items-center">
      <BlueskyIcon className="size-3.5" tooltip={false} />
      <span className="sr-only">Bluesky</span>
    </span>
  );
}

export function PersonCardAvatar({
  className,
  person,
  ring = "avatar",
  size,
}: {
  className?: string;
  person: ExplorePerson;
  ring?: "avatar" | "card";
  size: number;
}) {
  return (
    <UserAvatar
      avatarUrl={person.avatarUrl}
      className={cn(
        "aspect-square flex-none rounded-[30%]!",
        ring === "avatar"
          ? "avatar-ring"
          : "ring-4 ring-[hsl(var(--background-alt))]",
        className
      )}
      seed={person.id}
      size={size}
      user={
        person.source === "asm"
          ? {
              avatarUrl: person.avatarUrl,
              id: person.id,
              username: person.handle,
            }
          : undefined
      }
    />
  );
}

function PreviewTrigger({
  children,
  className,
  label,
  onPreview,
}: {
  children: ReactNode;
  className?: string;
  label: string;
  onPreview: () => void;
}) {
  return (
    <button
      aria-label={label}
      className={cn(
        "focus-visible:outline-ring rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2",
        className
      )}
      onClick={onPreview}
      type="button"
    >
      {children}
    </button>
  );
}

function PersonName({
  onPreview,
  person,
}: {
  onPreview: () => void;
  person: ExplorePerson;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <button
        className="focus-visible:outline-ring min-w-0 truncate rounded-sm text-left text-[15px] leading-tight font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={onPreview}
        type="button"
      >
        {person.displayName}
      </button>
      {person.source === "asm" ? (
        <UserBadge
          badge={person.badge ?? null}
          badges={person.badges}
          communityRoles={person.communityMemberships}
        />
      ) : null}
      <PersonNetworkMark source={person.source} />
    </div>
  );
}

export function PersonStats({
  followers,
  person,
}: {
  followers: number;
  person: ExplorePerson;
}) {
  return (
    <div className="text-muted-foreground mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="inline-flex items-center gap-1">
        <Users aria-hidden className="size-3.5" />
        <span className="text-foreground font-medium tabular-nums">
          {formatNumber(followers)}
        </span>
        followers
      </span>
      {person.source === "asm" && person.aura !== undefined ? (
        <span className="inline-flex items-center gap-1">
          <Flame
            aria-hidden
            className={cn("size-3.5", getAuraFlameClass(person.aura))}
          />
          <span className="text-foreground font-medium tabular-nums">
            {formatNumber(person.aura)}
          </span>
          aura
        </span>
      ) : null}
      {person.source !== "asm" && person.posts !== undefined ? (
        <span className="inline-flex items-center gap-1">
          <MessageCircle aria-hidden className="size-3.5" />
          <span className="text-foreground font-medium tabular-nums">
            {formatNumber(person.posts)}
          </span>
          posts
        </span>
      ) : null}
    </div>
  );
}

interface ExplorePeopleCardProps {
  followers: number;
  isFollowing: boolean;
  onFollowStateChange: (next: {
    followers: number;
    isFollowing: boolean;
  }) => void;
  onPreview: (person: ExplorePerson) => void;
  person: ExplorePerson;
}

export function ExplorePeopleCard({
  followers,
  isFollowing,
  onFollowStateChange,
  onPreview,
  person,
}: ExplorePeopleCardProps) {
  const [bannerFailed, setBannerFailed] = useState(false);
  const openPreview = () => onPreview(person);
  const joinedLabel = joinedAgoLabel(person.joinedAt);

  if (person.isNew && joinedLabel) {
    return (
      <article
        aria-label={person.displayName}
        className="sidebar-subcard overflow-hidden rounded-2xl p-3.5"
      >
        <div className="flex items-center gap-3">
          <PreviewTrigger
            className="block shrink-0"
            label={`Preview ${person.displayName} avatar`}
            onPreview={openPreview}
          >
            <PersonCardAvatar
              className="size-11 rounded-2xl!"
              person={person}
              size={44}
            />
          </PreviewTrigger>
          <div className="min-w-0 flex-1">
            <PersonName onPreview={openPreview} person={person} />
            <p className="text-muted-foreground mt-1 flex items-center gap-1 text-xs">
              <Clock aria-hidden className="size-3 shrink-0" />
              Joined {joinedLabel}
            </p>
          </div>
        </div>
        <PeopleFollowButton
          className="mt-3.5"
          followers={followers}
          isFollowing={isFollowing}
          onStateChange={onFollowStateChange}
          person={person}
        />
      </article>
    );
  }

  const bannerSrc =
    person.bannerUrl && !bannerFailed
      ? getSecureImageUrl(person.bannerUrl)
      : null;

  if (bannerSrc) {
    return (
      <article
        aria-label={person.displayName}
        className="sidebar-subcard group overflow-hidden rounded-2xl"
      >
        <PreviewTrigger
          className="relative block h-24 w-full overflow-hidden rounded-none bg-[hsl(var(--muted))] focus-visible:outline-offset-[-2px]"
          label={`Preview ${person.displayName} header`}
          onPreview={openPreview}
        >
          <Image
            alt=""
            className="object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04] motion-reduce:transition-none"
            fill
            loading="eager"
            onError={() => setBannerFailed(true)}
            sizes="(max-width: 640px) 100vw, 320px"
            src={bannerSrc}
            unoptimized
          />
        </PreviewTrigger>
        <div className="px-3.5 pb-3.5">
          <PreviewTrigger
            className="relative -mt-7 block w-fit"
            label={`Preview ${person.displayName} avatar`}
            onPreview={openPreview}
          >
            <PersonCardAvatar
              className="size-14 rounded-2xl!"
              person={person}
              ring="card"
              size={56}
            />
          </PreviewTrigger>
          <div className="mt-2">
            <PersonName onPreview={openPreview} person={person} />
            <p className="text-muted-foreground mt-0.5 truncate text-xs">
              @{person.handle}
            </p>
          </div>
          {person.bio ? (
            <p className="text-muted-foreground mt-1.5 line-clamp-3 text-sm leading-snug wrap-break-word">
              {person.bio}
            </p>
          ) : null}
          <PersonStats followers={followers} person={person} />
          <PeopleFollowButton
            className="mt-3.5"
            followers={followers}
            isFollowing={isFollowing}
            onStateChange={onFollowStateChange}
            person={person}
          />
        </div>
      </article>
    );
  }

  return (
    <article
      aria-label={person.displayName}
      className="sidebar-subcard overflow-hidden rounded-2xl p-3.5"
    >
      <PreviewTrigger
        className="block w-fit"
        label={`Preview ${person.displayName} avatar`}
        onPreview={openPreview}
      >
        <PersonCardAvatar
          className="size-12 rounded-2xl!"
          person={person}
          size={48}
        />
      </PreviewTrigger>
      <div className="mt-2.5">
        <PersonName onPreview={openPreview} person={person} />
        <p className="text-muted-foreground mt-0.5 truncate text-xs">
          @{person.handle}
        </p>
      </div>
      {person.bio ? (
        <p className="text-muted-foreground mt-1.5 line-clamp-3 text-sm leading-snug wrap-break-word">
          {person.bio}
        </p>
      ) : null}
      <PersonStats followers={followers} person={person} />
      <PeopleFollowButton
        className="mt-3.5"
        followers={followers}
        isFollowing={isFollowing}
        onStateChange={onFollowStateChange}
        person={person}
      />
    </article>
  );
}
