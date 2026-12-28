"use client";

import type { ExternalAuthor } from "@asm/protocols/contracts";
import {
  externalAuthorSchema,
  mastodonAuthorSchema,
} from "@asm/protocols/discovery";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@asm/ui/shadui/tooltip";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import type { ReactNode } from "react";
import { useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { PostInlineContent } from "@/components/posts/content/post-inline-content";
import { useMediaQuery } from "@/hooks/use-media-query";
import { blueskyProfilePath } from "@/lib/protocols/paths";
import { readProtocolResource } from "@/lib/protocols/read-resource";
import { formatNumber } from "@/lib/utils";
import { getSecureImageUrl } from "@/lib/utils/image-url";

import { BlueskyWarning } from "./bluesky-warning";
import { ExternalFollowButton } from "./external-follow-button";
import { ExternalSourceIcon } from "./mastodon-icon";

interface ExternalAuthorTooltipProps {
  author: ExternalAuthor;
  children: ReactNode;
}

export function ExternalAuthorTooltip(props: ExternalAuthorTooltipProps) {
  const desktop = useMediaQuery("(min-width: 768px)");
  return desktop ? <DesktopExternalAuthorTooltip {...props} /> : props.children;
}

function DesktopExternalAuthorTooltip({
  author,
  children,
}: ExternalAuthorTooltipProps) {
  const [open, setOpen] = useState(false);
  const { user } = useSession();
  const profile = useQuery({
    enabled: open,
    queryFn: async ({ signal }) =>
      (author.source === "mastodon"
        ? mastodonAuthorSchema
        : externalAuthorSchema
      ).parse(
        await readProtocolResource(
          `/api/protocols/${author.source}/profile?${new URLSearchParams({ actor: author.id })}`,
          signal
        )
      ),
    queryKey: [
      `${author.source}-author-preview`,
      author.id,
      user?.id ?? "guest",
    ],
    retry: false,
    staleTime: 60_000,
  });
  const person =
    (profile.isError && author.source === "mastodon"
      ? undefined
      : profile.data) ?? author;
  const href = blueskyProfilePath(person.id);
  return (
    <TooltipProvider delayDuration={350}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent
          className="w-80 overflow-hidden p-0"
          sideOffset={6}
          onClick={(event) => event.stopPropagation()}
        >
          <BlueskyWarning key={person.id} item={{ author: person }}>
            <div
              className={`relative h-20 bg-cover bg-center ${person.source === "mastodon" ? "bg-[#6364ff]/25" : "bg-[#0085ff]/20"}`}
              style={
                person.bannerUrl
                  ? {
                      backgroundImage: `url(${getSecureImageUrl(person.bannerUrl)})`,
                    }
                  : undefined
              }
            >
              <div className="absolute inset-0 bg-linear-to-t from-[hsl(var(--background-alt))] to-transparent" />
            </div>
            <div className="relative space-y-3 px-3 pb-3">
              <div className="-mt-8 flex items-end justify-between gap-3">
                <Link
                  href={href}
                  className="rounded-xl bg-[hsl(var(--background-alt))] p-1"
                >
                  <UserAvatar avatarUrl={person.avatarUrl} size={56} />
                </Link>
                <ExternalFollowButton did={person.id} />
              </div>
              <Link href={href} className="block min-w-0">
                <span className="flex items-center gap-2 text-base font-semibold">
                  <span className="truncate">
                    {person.displayName || person.handle}
                  </span>
                  <ExternalSourceIcon source={person.source} tooltip={false} />
                </span>
                <span className="text-muted-foreground block truncate text-sm">
                  @{person.handle}
                </span>
              </Link>
              {person.description ? (
                <PostInlineContent
                  className="line-clamp-4 text-sm whitespace-pre-line"
                  content={person.description}
                  source={person.source}
                  linkBadge="chip"
                />
              ) : null}
              <div className="text-muted-foreground flex gap-4 text-xs">
                <span>
                  <strong className="text-foreground">
                    {person.upstreamCounts.followers === undefined
                      ? "—"
                      : formatNumber(person.upstreamCounts.followers)}
                  </strong>{" "}
                  Followers
                </span>
                <span>
                  <strong className="text-foreground">
                    {person.upstreamCounts.following === undefined
                      ? "—"
                      : formatNumber(person.upstreamCounts.following)}
                  </strong>{" "}
                  Following
                </span>
                <span>
                  <strong className="text-foreground">
                    {person.upstreamCounts.posts === undefined
                      ? "—"
                      : formatNumber(person.upstreamCounts.posts)}
                  </strong>{" "}
                  Posts
                </span>
              </div>
              {profile.isError ? (
                <p className="text-muted-foreground text-xs">
                  Profile details are temporarily unavailable.
                </p>
              ) : null}
            </div>
          </BlueskyWarning>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
