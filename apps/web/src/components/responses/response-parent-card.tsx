import type { PostParentData } from "@asm/db";
// oxlint-disable jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
import { parentPreviewAiBadge } from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalDetailPath, mastodonPostId } from "@asm/protocols/discovery";
import { ImageOff } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback } from "react";

import { CommunityAttribution } from "@/components/communities/card/community-attribution";
import { MediaPreviews } from "@/components/home/feedview/media-previews";
import UserAvatar from "@/components/layouts/user/user-avatar";
import UserBadge from "@/components/layouts/user/user-badge";
import { AiGeneratedBadge } from "@/components/media/ai-generated-badge";
import PostLinkedContent from "@/components/posts/content/post-linked-content";
import PostLinkEmbeds from "@/components/posts/embeds/link-embeds";
import { ExternalSourceIcon } from "@/components/protocols/mastodon-icon";
import { communityAccentStyle } from "@/lib/communities/accent";
import { isInteractiveTarget } from "@/lib/interactive-target";
import { parseStoredEmbeds } from "@/lib/link-embeds/shared";
import { blueskyProfilePath } from "@/lib/protocols/paths";
import { getPostPath } from "@/lib/seo/seo";
import { profilePath } from "@/lib/users/profile-path";
import { cn, formatRelativeDate } from "@/lib/utils";
import { getMediaProxyUrl } from "@/lib/utils/image-url";

interface ResponseParentCardProps {
  className?: string;
  // Null when the parent was hard-deleted: the response survives as a
  // tombstone so the thread stays readable.
  parent: PostParentData | null;
  parentPostId: string;
  external?: ExternalPost;
}

// The parent post rendered as the top node of a mini-thread: a full-width row
// whose avatar column carries a connector rail down to the reply below. Used
// when a response appears in a feed (profile Responses, home timeline), where
// there is no surrounding thread to convey the relationship.
export function ResponseParentRow({
  parent,
  parentPostId,
  external,
}: ResponseParentCardProps) {
  const router = useRouter();
  let href = parent
    ? getPostPath({
        community: parent.community,
        content: parent.content,
        id: parentPostId,
        isGust: parent.isGust,
        userId: parent.userId,
      })
    : `/posts/${parentPostId}`;
  if (
    external ||
    parentPostId.startsWith("at://") ||
    mastodonPostId.safeParse(parentPostId).success
  ) {
    href = externalDetailPath(external?.id ?? parentPostId);
  }

  const handleRowClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (isInteractiveTarget(e.target)) {
        return;
      }
      router.push(href);
    },
    [href, router]
  );

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter" && !isInteractiveTarget(e.target)) {
        e.preventDefault();
        router.push(href);
      }
    },
    [href, router]
  );

  if (!parent) {
    return (
      <div className="flex min-h-[2.5rem] items-stretch gap-3 sm:min-h-[2.75rem]">
        <div className="flex w-9 shrink-0 flex-col items-center sm:w-10">
          <span className="bg-muted text-muted-foreground relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl sm:h-10 sm:w-10">
            <ImageOff className="size-4" />
          </span>
          <span
            aria-hidden="true"
            className="bg-border -mt-1 -mb-3 w-0.5 flex-1"
          />
        </div>
        <div className="surface-3d mb-3 min-w-0 flex-1 rounded-xl! px-3 py-2.5 text-xs sm:text-sm">
          <p className="text-foreground font-medium">
            This post is unavailable
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            The original may have been removed or made private. This response is
            still available.
          </p>
          <Link
            className="text-primary mt-2 inline-block text-xs font-medium hover:underline"
            href={href}
          >
            Check original post
          </Link>
        </div>
      </div>
    );
  }

  const username = parent.user?.username ?? "unknown";
  const profileHref = external
    ? blueskyProfilePath(external.author.id)
    : profilePath(username);
  const displayName = parent.user?.displayName || username;

  const embeds = parseStoredEmbeds(parent.embeds);
  const aiBadge = parentPreviewAiBadge(parent, external);
  return (
    <div className="relative" data-response-source={parentPostId}>
      {parent.community ? (
        <span
          aria-hidden="true"
          className="community-accent-rail pointer-events-none absolute inset-y-0 -left-4 w-0.5"
          data-testid="response-source-community-rail"
          style={communityAccentStyle(parent.community.accentColor ?? "ember")}
        />
      ) : null}
      {parent.community ? (
        <CommunityAttribution
          className="mb-2.5"
          community={{
            accentColor: parent.community.accentColor ?? "ember",
            id: parent.community.id ?? parent.community.slug,
            name: parent.community.name ?? parent.community.slug,
            slug: parent.community.slug,
          }}
        />
      ) : null}
      <div className="flex min-h-[2.75rem] items-stretch gap-3 sm:min-h-[3rem]">
        <div className="flex w-9 shrink-0 flex-col items-center sm:w-10">
          <Link
            aria-label={`View @${username}'s profile`}
            className="relative z-10 shrink-0"
            href={profileHref}
          >
            <UserAvatar
              className="h-9 w-9 sm:h-10 sm:w-10"
              size={36}
              user={parent.user}
            />
          </Link>
          {
            // Connector rail: continues the thread seamlessly from behind the parent avatar down to
            // behind the reply avatar below.
          }
          <span
            aria-hidden="true"
            className="bg-border -mt-1 -mb-3 w-0.5 flex-1"
          />
        </div>

        <div
          className="group/parent min-w-0 flex-1 cursor-pointer pb-1.5 sm:pb-2"
          onClick={handleRowClick}
          onKeyDown={handleRowKeyDown}
        >
          <div className="flex min-w-0 items-center gap-1.5 text-xs sm:gap-2 sm:text-sm">
            <Link
              className="text-foreground truncate font-semibold hover:underline"
              href={href}
            >
              {displayName}
            </Link>
            {external ? <ExternalSourceIcon source={external.source} /> : null}
            <UserBadge
              badge={parent.user?.badge}
              badges={parent.user?.badges}
              communityRoles={parent.user?.communityMemberships}
            />
            <Link
              className="text-muted-foreground truncate hover:underline"
              href={profileHref}
            >
              @{username}
            </Link>
            {parent.isGust ? (
              <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-1.5 text-[10px] font-semibold">
                Gust
              </span>
            ) : null}
            <span className="text-muted-foreground shrink-0">·</span>
            <Link
              className="text-muted-foreground shrink-0 hover:underline"
              href={href}
              suppressHydrationWarning
            >
              {formatRelativeDate(parent.createdAt)}
            </Link>
          </div>
          {parent.content ? (
            <div className="mt-1 line-clamp-6">
              <PostLinkedContent
                content={parent.content}
                embeds={embeds}
                sourceSegments={external?.segments}
              />
            </div>
          ) : null}
          {aiBadge ? (
            <AiGeneratedBadge className="mt-2 w-fit" media={aiBadge} />
          ) : null}
          {parent.attachments?.length ? (
            <div className="surface-3d mt-2.5 overflow-hidden rounded-xl! p-1">
              {parent.explicitContent ? (
                <div className="grid h-36 grid-flow-col gap-1 overflow-hidden rounded-lg">
                  {parent.attachments.map((media) => (
                    <div key={media.id} className="relative overflow-hidden">
                      {media.type === "IMAGE" || media.type === "VIDEO" ? (
                        <Image
                          alt=""
                          className="object-cover opacity-60 blur-lg saturate-50"
                          fill
                          sizes="320px"
                          src={getMediaProxyUrl(media)}
                          unoptimized
                        />
                      ) : (
                        <span className="text-muted-foreground text-xs">
                          Sensitive attachment
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <MediaPreviews
                  attachments={parent.attachments}
                  autoPlayVideos={false}
                  interactive={false}
                />
              )}
            </div>
          ) : null}
          {embeds.length > 0 ? (
            <div
              className={cn(
                "max-w-md sm:max-w-lg",
                parent.explicitContent &&
                  "pointer-events-none opacity-60 blur-lg saturate-50"
              )}
            >
              <PostLinkEmbeds embeds={embeds} />
            </div>
          ) : null}
          {!parent.content &&
          !parent.attachments?.length &&
          embeds.length === 0 ? (
            <p className="text-muted-foreground mt-1 min-w-0 text-xs italic sm:text-sm">
              Post
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// A compact embed of the post a response replies to, sitting above the reply.
// Tonal elevation (surface + self-colored edge) rather than an accent bar.
export default function ResponseParentCard({
  className,
  external,
  parent,
  parentPostId,
}: ResponseParentCardProps) {
  if (!parent) {
    return (
      <div
        className={cn(
          "surface-3d text-muted-foreground flex items-center gap-2 rounded-xl! px-3 py-2 text-xs",
          className
        )}
      >
        <ImageOff className="size-3.5 shrink-0" />
        <div>
          <p className="font-medium">This post is unavailable</p>
          <p className="mt-1">
            The original may have been removed or made private.
          </p>
          <Link
            className="text-primary mt-2 inline-block font-medium hover:underline"
            href={
              parentPostId.startsWith("at://")
                ? `/network/bluesky?uri=${encodeURIComponent(parentPostId)}`
                : `/posts/${parentPostId}`
            }
          >
            Check original post
          </Link>
        </div>
      </div>
    );
  }

  const username = parent.user?.username ?? "unknown";
  const displayName = parent.user?.displayName || username;
  const aiBadge = parentPreviewAiBadge(parent, external, true);
  const thumbnails = parent.attachments.filter(
    (media) => media.type === "IMAGE" || media.type === "VIDEO"
  );

  return (
    <Link
      className={cn(
        "group/parent surface-3d block rounded-xl! px-3 py-2.5 transition-colors",
        className
      )}
      href={getPostPath({
        content: parent.content,
        id: parentPostId,
        isGust: parent.isGust,
        userId: parent.userId,
      })}
    >
      <div className="flex items-center gap-2 text-xs">
        <UserAvatar
          className="h-5 w-5 rounded-md"
          size={20}
          user={parent.user}
        />
        <span className="text-foreground truncate font-semibold">
          {displayName}
        </span>
        <span className="text-muted-foreground truncate">@{username}</span>
        <span className="text-muted-foreground shrink-0">·</span>
        <span
          className="text-muted-foreground shrink-0"
          suppressHydrationWarning
        >
          {formatRelativeDate(parent.createdAt)}
        </span>
      </div>

      {aiBadge ? (
        <AiGeneratedBadge className="mt-1.5 w-fit" media={aiBadge} />
      ) : null}
      <div className="mt-1.5 flex items-start gap-2">
        {parent.isGust ? <span className="chip-3d text-xs">Gust</span> : null}
        {thumbnails.length ? (
          <span className="surface-3d flex shrink-0 gap-1 rounded-lg! p-1">
            {thumbnails.slice(0, 4).map((media, index) => (
              <span
                key={media.id}
                className="relative block size-9 overflow-hidden rounded-md"
              >
                <Image
                  alt={media.altText ?? ""}
                  className={cn(
                    "object-cover",
                    parent.explicitContent && "opacity-60 blur-lg saturate-50"
                  )}
                  fill
                  sizes="36px"
                  src={getMediaProxyUrl(media)}
                  unoptimized
                />
                {index === 3 && thumbnails.length > 4 ? (
                  <span className="absolute inset-0 grid place-items-center bg-black/55 text-xs text-white">
                    +{thumbnails.length - 4}
                  </span>
                ) : null}
              </span>
            ))}
          </span>
        ) : null}
        {parent.content ? (
          <p className="text-muted-foreground line-clamp-2 min-w-0 text-xs leading-relaxed">
            {parent.content}
          </p>
        ) : null}
        {!parent.content && !thumbnails.length ? (
          <p className="text-muted-foreground min-w-0 text-xs italic">
            Media post
          </p>
        ) : null}
      </div>
    </Link>
  );
}
