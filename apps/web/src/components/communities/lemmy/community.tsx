"use client";

import { lemmyMarkdown } from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";
import { Badge } from "@asm/ui/shadui/badge";
import { Button } from "@asm/ui/shadui/button";
import { Globe, Users } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import CommunityAvatar from "@/components/communities/card/community-avatar";
import { lemmyPath } from "@/lib/communities/lemmy-path";
import { cn, formatNumber } from "@/lib/utils";

export function lemmyImage(path: string | null) {
  return path?.startsWith("/api/media/lemmy?") ? path : null;
}

export function LemmyIdentity({
  community,
  compact = false,
}: {
  community: LemmyCommunity;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const hideMedia = compact && community.nsfw;
  const banner = !failed && !hideMedia && lemmyImage(community.banner);
  const Title = compact ? "h3" : "h1";
  return (
    <>
      <div
        className={cn(
          "from-primary/25 to-muted relative bg-linear-to-br",
          compact ? "h-28 sm:h-36" : "h-36 sm:h-48"
        )}
      >
        {banner ? (
          <Image
            alt=""
            className="object-cover"
            fill
            onError={() => setFailed(true)}
            sizes={
              compact
                ? "(max-width: 640px) 100vw, 420px"
                : "(max-width: 800px) 100vw, 800px"
            }
            src={banner}
            unoptimized
          />
        ) : null}
        <div className="absolute inset-x-0 bottom-0 h-16 bg-linear-to-b from-transparent to-[hsl(var(--background-alt))]" />
        <Badge
          variant="outline"
          className="bg-muted absolute top-3 left-3 gap-1.5"
        >
          <Globe aria-hidden className="text-primary size-3.5" />
          Lemmy · Read only{community.nsfw ? " · 18+" : ""}
        </Badge>
      </div>
      <div className="relative -mt-8 px-4 sm:-mt-10 sm:px-5">
        <CommunityAvatar
          accentColor="slate"
          avatarUrl={hideMedia ? null : lemmyImage(community.icon)}
          className="size-14 sm:size-18"
          name={community.title}
          slug={community.id}
        />
        <Title
          className={cn(
            "text-foreground mt-3 font-bold tracking-tight",
            compact
              ? "truncate text-lg sm:text-xl"
              : "text-2xl wrap-anywhere sm:text-3xl"
          )}
        >
          {community.title}
        </Title>
        <p className="text-muted-foreground truncate text-sm">
          {community.handle}
        </p>
      </div>
    </>
  );
}

export function LemmyStats({ community }: { community: LemmyCommunity }) {
  return (
    <div className="text-muted-foreground border-border/60 mx-4 mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t py-3 text-[13px] tabular-nums sm:mx-5">
      <span className="flex items-center gap-1.5">
        <Users aria-hidden className="text-primary size-4" />
        {formatNumber(community.subscribers)} subscribers
      </span>
      <span>{formatNumber(community.posts)} posts</span>
      <span>{formatNumber(community.activeMonthly)} active/month</span>
    </div>
  );
}

export function LemmyCommunityCard({
  community,
}: {
  community: LemmyCommunity;
}) {
  return (
    <Link
      className="surface-3d sidebar-subcard-interactive isolate flex h-full min-w-0 flex-col overflow-hidden rounded-2xl!"
      href={lemmyPath("community", community.ref)}
      prefetch={false}
    >
      <LemmyIdentity compact community={community} />
      <div className="mt-2 flex-1 px-4 sm:px-5">
        <p className="text-muted-foreground line-clamp-2 min-h-10 text-sm wrap-anywhere sm:min-h-11 sm:text-[15px]">
          {community.nsfw
            ? "Open this community to review its 18+ notice."
            : lemmyMarkdown(community.description.slice(0, 500))
                .map((span) => span.text)
                .join("")}
        </p>
      </div>
      <LemmyStats community={community} />
    </Link>
  );
}

export function CommunityNotice({
  children,
  retry,
}: {
  children: React.ReactNode;
  retry?: () => void;
}) {
  return (
    <output className="text-muted-foreground flex flex-wrap items-center gap-3 py-3 text-sm">
      {children}
      {retry ? (
        <Button
          type="button"
          variant="premium-neutral"
          size="sm"
          onClick={retry}
        >
          Retry
        </Button>
      ) : null}
    </output>
  );
}

export function CommunitySegments<Value extends string>({
  className,
  label,
  options,
  value,
  onChange,
}: {
  className?: string;
  label: string;
  options: readonly Value[];
  value: Value;
  onChange: (next: Value) => void;
}) {
  return (
    <fieldset
      className={cn(
        "segmented-3d flex min-w-0 gap-1 rounded-xl! p-1",
        className
      )}
    >
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <button
          key={option}
          aria-pressed={option === value}
          className={cn(
            "focus-visible:ring-ring h-9 flex-1 cursor-pointer rounded-lg px-3 text-sm font-semibold capitalize transition-colors focus-visible:ring-2",
            option === value
              ? "segment-3d-orange"
              : "text-muted-foreground hover:text-foreground"
          )}
          onClick={() => onChange(option)}
          type="button"
        >
          {option}
        </button>
      ))}
    </fieldset>
  );
}
