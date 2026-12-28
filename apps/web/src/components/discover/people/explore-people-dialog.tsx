"use client";

import { joinedAgoLabel } from "@asm/protocols/discovery";
import type { ExplorePerson } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import {
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@asm/ui/shadui/dialog";
import { ArrowUpRight, Clock } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import UserBadge from "@/components/layouts/user/user-badge";
import { getSecureImageUrl } from "@/lib/utils/image-url";

import {
  PersonCardAvatar,
  PersonNetworkMark,
  PersonStats,
} from "./explore-people-card";
import { PeopleFollowButton } from "./explore-people-follow-button";

export function ExplorePeopleDialog({
  followers,
  isFollowing,
  onFollowStateChange,
  person,
}: {
  followers: number;
  isFollowing: boolean;
  onFollowStateChange: (next: {
    followers: number;
    isFollowing: boolean;
  }) => void;
  person: ExplorePerson;
}) {
  const [bannerFailed, setBannerFailed] = useState(false);
  const bannerSrc =
    person.bannerUrl && !bannerFailed
      ? getSecureImageUrl(person.bannerUrl)
      : null;
  const joinedLabel = joinedAgoLabel(person.joinedAt);
  const networkName = {
    asm: "asocialmedia",
    bluesky: "Bluesky",
    mastodon: "Mastodon",
  }[person.source];

  return (
    <DialogContent className="max-h-[90dvh] max-w-sm gap-0 overflow-x-hidden overflow-y-auto p-0">
      {bannerSrc ? (
        <div className="relative h-28 w-full overflow-hidden bg-[hsl(var(--muted))]">
          <Image
            alt=""
            className="object-cover"
            fill
            onError={() => setBannerFailed(true)}
            sizes="384px"
            src={bannerSrc}
            unoptimized
          />
        </div>
      ) : null}
      <div className={bannerSrc ? "px-4 pb-4" : "px-4 pt-4 pb-4"}>
        <div className={bannerSrc ? "relative -mt-8 w-fit" : "w-fit"}>
          <PersonCardAvatar
            className="size-16 rounded-2xl!"
            person={person}
            ring="card"
            size={64}
          />
        </div>
        <div className="mt-3 flex min-w-0 items-center gap-1.5">
          <DialogTitle className="min-w-0 truncate text-lg leading-tight font-semibold tracking-tight">
            {person.displayName}
          </DialogTitle>
          {person.source === "asm" ? (
            <UserBadge
              badge={person.badge ?? null}
              badges={person.badges}
              communityRoles={person.communityMemberships}
            />
          ) : null}
          <PersonNetworkMark source={person.source} />
        </div>
        <DialogDescription className="sr-only">
          Profile preview for {person.displayName} on {networkName}
        </DialogDescription>
        <p className="text-muted-foreground mt-0.5 truncate text-sm">
          @{person.handle}
        </p>
        {person.bio ? (
          <p className="text-muted-foreground mt-3 text-sm leading-relaxed wrap-break-word">
            {person.bio}
          </p>
        ) : null}
        {joinedLabel ? (
          <p className="text-muted-foreground mt-3 flex items-center gap-1.5 text-xs">
            <Clock aria-hidden className="size-3.5" />
            Joined {joinedLabel}
          </p>
        ) : null}
        <PersonStats followers={followers} person={person} />
        <div className="mt-4 flex flex-col gap-2">
          <PeopleFollowButton
            followers={followers}
            isFollowing={isFollowing}
            onStateChange={onFollowStateChange}
            person={person}
          />
          <Button
            asChild
            className="w-full rounded-full! px-3 text-xs! font-semibold tracking-tight hover:transform-none"
            size="sm"
            variant="premium-neutral"
          >
            <Link href={person.href}>
              View profile
              <ArrowUpRight aria-hidden className="size-3.5" />
            </Link>
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}
