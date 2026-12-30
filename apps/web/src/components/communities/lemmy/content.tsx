"use client";

import { lemmyMarkdown, lemmyPath } from "@asm/protocols/contracts";
import type { LemmyDiscussion, LemmyPost } from "@asm/protocols/contracts";
import { lemmyShareTarget } from "@asm/ui/lib/lemmy-share";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import {
  ArrowBigUp,
  Bookmark,
  ExternalLink,
  MessageSquare,
  Repeat2,
  ShieldAlert,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  FEED_POST_ACTION,
  FeedPostSurface,
} from "@/components/home/feedview/feed-post-surface";
import ShareButton from "@/components/home/feedview/share-button";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { useSession } from "@/lib/auth/session-context";
import { communityAccentStyle } from "@/lib/communities/accent";
import { cn, formatNumber, formatRelativeDate } from "@/lib/utils";
import { useComposerStore } from "@/store/composer-store";

import { LemmyBookmarkButton } from "./bookmark-button";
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

function Byline({ item }: { item: Pick<LemmyPost, "author" | "published"> }) {
  return (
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
  );
}

const iconAction = cn(FEED_POST_ACTION, "w-7 px-0 sm:w-7.5 sm:px-0");

function LemmyPostActions({
  post,
  communityHandle,
  discussionHref,
  matureCommunity,
}: {
  post: LemmyPost;
  discussionHref?: string;
  communityHandle?: string;
  matureCommunity: boolean;
}) {
  const { user } = useSession();
  const postOnAsm = useComposerStore((state) => state.shareLemmy);
  const source = externalUrl(post.id);
  const score = `${formatNumber(post.score)} ${post.score === 1 ? "point" : "points"}`;
  const comments = `${formatNumber(post.comments)} ${post.comments === 1 ? "comment" : "comments"}`;
  return (
    <div className="text-muted-foreground -mx-1 flex items-center justify-between text-xs font-medium whitespace-nowrap tabular-nums sm:text-[13px]">
      <div className="flex items-center gap-4">
        <span className="inline-flex items-center gap-1.5 pl-1" title={score}>
          <button
            type="button"
            disabled
            aria-label={`Lemmy score, ${score}`}
            className="btn-3d-gray text-muted-foreground inline-flex size-7 cursor-default items-center justify-center sm:size-7.5"
          >
            <ArrowBigUp aria-hidden className="size-4 sm:size-4.5" />
          </button>
          <span aria-hidden>{formatNumber(post.score)}</span>
        </span>
        {discussionHref ? (
          <Link
            className={FEED_POST_ACTION}
            aria-label={comments}
            title={comments}
            href={discussionHref}
            prefetch={false}
          >
            <MessageSquare
              aria-hidden
              className={cn("size-4", post.comments > 0 && "fill-current")}
            />
            {formatNumber(post.comments)}
          </Link>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        {source && !post.nsfw && !matureCommunity ? (
          <>
            {user ? (
              <button
                type="button"
                className={iconAction}
                title="Post on asocialmedia"
                onClick={() =>
                  postOnAsm(
                    lemmyShareTarget(post, source.href, communityHandle)
                  )
                }
              >
                <Repeat2 aria-hidden className="size-4 sm:size-4.5" />
                <span className="sr-only">Post on asocialmedia</span>
              </button>
            ) : null}
            <ShareButton
              externalPost
              dialogTitle="Share from Lemmy"
              shareUrl={source.href}
              title={post.title}
              description={post.title}
            />
          </>
        ) : null}
        {source ? (
          <a
            className={iconAction}
            href={source.href}
            aria-label={`Open on ${source.hostname}`}
            title={`Open on ${source.hostname}`}
            rel={externalRel}
            target="_blank"
          >
            <ExternalLink aria-hidden className="size-4" />
          </a>
        ) : null}
      </div>
    </div>
  );
}

export function LemmyPostCard({
  post,
  communityHandle,
  detail = false,
  matureCommunity = false,
}: {
  matureCommunity?: boolean;
  post: LemmyPost;
  communityHandle?: string;
  detail?: boolean;
}) {
  const { user } = useSession();
  const href = lemmyPath("post", post.ref);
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
            <header className="-mr-1 flex items-center justify-between gap-2">
              <Byline item={post} />
              <div className="text-muted-foreground -my-1.5 flex shrink-0">
                {user ? (
                  <LemmyBookmarkButton post={post} viewer={user.id} />
                ) : (
                  <Link
                    href={`/login?next=${encodeURIComponent(href)}`}
                    aria-label="Sign in to bookmark"
                    className={iconAction}
                    prefetch={false}
                  >
                    <Bookmark className="size-4 sm:size-4.5" aria-hidden />
                  </Link>
                )}
              </div>
            </header>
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
            <LemmyPostActions
              communityHandle={communityHandle}
              post={post}
              discussionHref={detail ? undefined : href}
              matureCommunity={matureCommunity}
            />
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
        communityHandle={discussion.community.handle}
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
