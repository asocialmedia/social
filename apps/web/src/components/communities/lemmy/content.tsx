"use client";

import { lemmyLink, lemmyMarkdown, lemmyPath } from "@asm/protocols/contracts";
import type { LemmyDiscussion, LemmyPost } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { ArrowUpRight, MessageSquare, Share2, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  FEED_POST_ACTION,
  FeedPostSurface,
} from "@/components/home/feedview/feed-post-surface";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { useSession } from "@/lib/auth/session-context";
import { communityAccentStyle } from "@/lib/communities/accent";
import { cn, formatNumber, formatRelativeDate } from "@/lib/utils";
import { useComposerStore } from "@/store/composer-store";

import { LemmyCommentPeek } from "./comment-peek";
import { CommunityNotice } from "./community";
import { LemmyEddies } from "./eddies";
import { externalRel, externalUrl, LemmyMarkdown } from "./markdown";
import { PostPreview } from "./preview";

export function MatureNotice({
  children,
  mature,
  backHref,
}: {
  children: ReactNode;
  mature: boolean;
  backHref?: string;
}) {
  const [confirmed, setConfirmed] = useState(false);
  if (!mature || confirmed) {
    return children;
  }
  return (
    <Card className="mx-4 my-4 flex flex-wrap items-center gap-3 self-center p-5">
      <ShieldAlert className="text-primary size-5" aria-hidden />
      <p className="flex-1 text-sm">This content on Lemmy is marked 18+.</p>
      {backHref ? (
        <Button asChild variant="premium-neutral">
          <Link href={backHref}>Go back</Link>
        </Button>
      ) : null}
      <Button
        type="button"
        variant="premium"
        onClick={() => setConfirmed(true)}
      >
        Show content
      </Button>
    </Card>
  );
}

function Byline({
  item,
}: {
  item: Pick<LemmyPost, "author" | "published" | "score">;
}) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5 text-xs sm:text-sm">
        <bdi className="text-foreground truncate font-semibold">
          {item.author}
        </bdi>
        <span className="text-muted-foreground">·</span>
        <time
          className="text-muted-foreground shrink-0"
          dateTime={item.published}
        >
          {formatRelativeDate(item.published)}
        </time>
      </div>
      <span className="text-muted-foreground text-xs tabular-nums">
        {formatNumber(item.score)} {item.score === 1 ? "point" : "points"}
      </span>
    </div>
  );
}

export function SourceLink({ href }: { href: string }) {
  const link = externalUrl(href);
  return link ? (
    <a
      className={cn(FEED_POST_ACTION, "max-w-full")}
      href={link.href}
      rel={externalRel}
      target="_blank"
    >
      <span className="truncate">Open on {link.hostname}</span>
      <ArrowUpRight aria-hidden className="size-4 shrink-0" />
    </a>
  ) : null;
}

export function LemmyPostCard({
  post,
  detail = false,
  matureCommunity = false,
}: {
  matureCommunity?: boolean;
  post: LemmyPost;
  detail?: boolean;
}) {
  const href = lemmyPath("post", post.ref);
  const { user } = useSession();
  const original =
    user && !post.nsfw && !matureCommunity ? lemmyLink(post.id) : null;
  const share = useComposerStore((state) => state.shareLemmy);
  return (
    <article className="animate-in fade-in [animation-duration:300ms] motion-reduce:animate-none">
      <FeedPostSurface
        className={detail ? "border-x-0 border-b-0" : undefined}
        rail={
          <span
            aria-hidden="true"
            className="community-accent-rail pointer-events-none absolute inset-y-0 left-0 z-10 w-0.5"
            style={communityAccentStyle("ember")}
          />
        }
      >
        <div className="flex items-start gap-3">
          <UserAvatar seed={post.author} className="size-9 sm:size-10" />
          <div className="min-w-0 flex-1 space-y-2.5">
            <Byline item={post} />
            {detail ? (
              <h1 className="text-xl leading-tight font-bold wrap-anywhere sm:text-2xl">
                {post.title}
              </h1>
            ) : (
              <Link
                className="block space-y-1 no-underline"
                href={href}
                prefetch={false}
              >
                <h2 className="text-base leading-snug font-semibold wrap-anywhere sm:text-lg">
                  {post.title}
                </h2>
                {post.body ? (
                  <p className="text-foreground line-clamp-3 text-sm leading-relaxed wrap-anywhere sm:text-[15px]">
                    {lemmyMarkdown(post.body.slice(0, 800))
                      .map((span) => span.text)
                      .join("")}
                  </p>
                ) : null}
              </Link>
            )}
            {detail && post.body ? <LemmyMarkdown text={post.body} /> : null}
            <PostPreview post={post} />
            <div className="-mx-1 flex flex-wrap items-center justify-between gap-2">
              {detail ? null : (
                <Link className={FEED_POST_ACTION} href={href} prefetch={false}>
                  <MessageSquare aria-hidden className="size-4" />
                  {formatNumber(post.comments)}{" "}
                  {post.comments === 1 ? "comment" : "comments"}
                </Link>
              )}
              {original ? (
                <button
                  type="button"
                  className={FEED_POST_ACTION}
                  onClick={() => share(original)}
                >
                  <Share2 aria-hidden className="size-4" />
                  Share to feed
                </button>
              ) : null}
              <SourceLink href={post.id} />
            </div>
            {!detail && post.comments > 0 && (
              <LemmyCommentPeek post={post} matureCommunity={matureCommunity} />
            )}
          </div>
        </div>
      </FeedPostSurface>
    </article>
  );
}

export function LemmyThread({
  discussion,
  retry,
}: {
  discussion: LemmyDiscussion;
  retry: () => void;
}) {
  return (
    <>
      <LemmyPostCard
        detail
        post={discussion.post}
        matureCommunity={discussion.community.nsfw}
      />
      <section className="border-border/60 border-t px-4 py-4">
        <h2 className="mb-2 text-lg font-bold">Discussion on Lemmy</h2>
        {discussion.partial ? (
          <CommunityNotice retry={retry}>
            Only part of this discussion is available. Open the original for the
            full thread.
          </CommunityNotice>
        ) : null}
        {!discussion.partial && !discussion.comments.length ? (
          <CommunityNotice>No public comments yet.</CommunityNotice>
        ) : null}
        <LemmyEddies comments={discussion.comments} />
      </section>
    </>
  );
}
