"use client";

import { lemmyLink, lemmyMarkdown, lemmyPath } from "@asm/protocols/contracts";
import type { LemmyDiscussion, LemmyPost } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { ArrowUpRight, MessageSquare, ShieldAlert } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  FEED_POST_ACTION,
  FeedPostSurface,
} from "@/components/home/feedview/feed-post-surface";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { communityAccentStyle } from "@/lib/communities/accent";
import { cn, formatNumber, formatRelativeDate } from "@/lib/utils";

import { LemmyBadge } from "./badge";
import { CommunityNotice, lemmyImage } from "./community";

const externalRel = "noopener noreferrer nofollow ugc";

function externalUrl(href: string | null | undefined) {
  const url = href && lemmyLink(href);
  return url ? new URL(url) : null;
}

export function LemmyMarkdown({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "text-foreground text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap sm:text-[15px]",
        className
      )}
    >
      {lemmyMarkdown(text).map((span, index) => {
        const link = externalUrl(span.href);
        const key = `span-${index}`;
        if (link) {
          return (
            <a
              className="text-primary underline underline-offset-2"
              href={link.href}
              key={key}
              rel={externalRel}
              target="_blank"
              title={link.hostname}
            >
              {span.text}
            </a>
          );
        }
        return (
          <span
            className={cn(
              span.style === "bold" && "font-bold",
              span.style === "italic" && "italic",
              span.style === "code" &&
                "bg-muted rounded px-1 font-mono text-sm",
              span.style === "quote" &&
                "text-muted-foreground border-primary/60 border-l-2 pl-2",
              span.style === "heading" && "text-lg font-bold"
            )}
            key={key}
          >
            {span.text}
          </span>
        );
      })}
    </div>
  );
}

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
  reply = false,
}: {
  item: Pick<LemmyPost, "author" | "published" | "score"> & { nsfw?: boolean };
  reply?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-2">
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
      {reply ? null : <LemmyBadge className="shrink-0" mature={item.nsfw} />}
    </div>
  );
}

function PostImage({ post }: { post: LemmyPost }) {
  const [failed, setFailed] = useState(false);
  const image = lemmyImage(post.image);
  if (!image || failed) {
    return null;
  }
  return (
    <Image
      alt={post.title}
      className="bg-muted max-h-[60dvh] w-full rounded-xl object-contain"
      height={500}
      onError={() => setFailed(true)}
      src={image}
      unoptimized
      width={800}
    />
  );
}

function PostPreview({ post }: { post: LemmyPost }) {
  const link = externalUrl(post.url);
  if (!link) {
    return <PostImage post={post} />;
  }
  return (
    <a
      className="embed-panel-3d block overflow-hidden rounded-2xl! hover:underline"
      href={link.href}
      rel={externalRel}
      target="_blank"
    >
      <PostImage post={post} />
      <div className="space-y-1 p-3 text-sm wrap-anywhere">
        <span className="text-primary flex items-center gap-1.5 font-semibold">
          {link.hostname}
          <ArrowUpRight aria-hidden className="size-4 shrink-0" />
        </span>
        {post.linkTitle ? (
          <p className="line-clamp-2 font-medium">{post.linkTitle}</p>
        ) : null}
        {post.linkDescription ? (
          <p className="text-muted-foreground line-clamp-3">
            {post.linkDescription}
          </p>
        ) : null}
      </div>
    </a>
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
}: {
  post: LemmyPost;
  detail?: boolean;
}) {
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
            <Byline item={post} />
            {detail ? (
              <h1 className="text-xl leading-tight font-bold wrap-anywhere sm:text-2xl">
                {post.title}
              </h1>
            ) : (
              <Link
                className="group/title block space-y-1"
                href={href}
                prefetch={false}
              >
                <h2 className="text-base leading-snug font-semibold wrap-anywhere group-hover/title:underline sm:text-lg">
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
              <SourceLink href={post.id} />
            </div>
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
      <LemmyPostCard detail post={discussion.post} />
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
        <ol className="divide-border/60 divide-y">
          {discussion.comments.map((comment) => (
            <li
              key={comment.id}
              className={cn(
                "flex min-w-0 items-start gap-3 py-3",
                comment.depth > 0 && "border-primary/30 border-l-2 pl-3"
              )}
              style={{
                marginInlineStart: `${Math.min(comment.depth, 6) * 0.75}rem`,
              }}
            >
              {comment.depth > 0 ? (
                <span className="sr-only">Reply level {comment.depth}</span>
              ) : null}
              <UserAvatar seed={comment.author} className="size-8 sm:size-9" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Byline item={comment} reply />
                <LemmyMarkdown text={comment.body} />
              </div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
