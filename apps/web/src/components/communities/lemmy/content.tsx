"use client";

import { lemmyLink, lemmyMarkdown } from "@asm/protocols/contracts";
import type { LemmyDiscussion, LemmyPost } from "@asm/protocols/contracts";
import { Badge } from "@asm/ui/shadui/badge";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { ArrowUpRight, MessageSquare, ShieldAlert } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";

import { lemmyPath } from "@/lib/communities/lemmy-path";
import { cn, formatNumber, formatRelativeDate } from "@/lib/utils";

import { CommunityNotice, lemmyImage } from "./community";

const externalRel = "noopener noreferrer nofollow ugc";

function externalUrl(href: string | null | undefined) {
  const url = href && lemmyLink(href);
  return url ? new URL(url) : null;
}

export function LemmyMarkdown({ text }: { text: string }) {
  return (
    <div className="text-foreground text-[15px] leading-relaxed wrap-anywhere whitespace-pre-wrap">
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
}: {
  children: ReactNode;
  mature: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false);
  if (!mature || confirmed) {
    return children;
  }
  return (
    <Card className="flex flex-wrap items-center gap-3 p-5">
      <ShieldAlert className="text-primary size-5" aria-hidden />
      <p className="flex-1 text-sm">This content on Lemmy is marked 18+.</p>
      <Button
        type="button"
        variant="premium-neutral"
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
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <bdi className="text-foreground font-semibold wrap-anywhere">
        {item.author}
      </bdi>
      <time dateTime={item.published}>
        {formatRelativeDate(item.published)}
      </time>
      <span>{formatNumber(item.score)} points</span>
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
      className="chip-3d block overflow-hidden rounded-xl! hover:underline"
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
      className="text-muted-foreground inline-flex items-center gap-1 text-sm wrap-anywhere hover:underline"
      href={link.href}
      rel={externalRel}
      target="_blank"
    >
      Open on {link.hostname}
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
    <Card className="space-y-3 rounded-2xl! p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="bg-muted">
          Lemmy{post.nsfw ? " · 18+" : ""}
        </Badge>
        <Byline item={post} />
      </div>
      {detail ? (
        <h1 className="text-2xl leading-tight font-bold wrap-anywhere sm:text-3xl">
          {post.title}
        </h1>
      ) : (
        <h2 className="text-xl leading-tight font-bold wrap-anywhere">
          <Link className="hover:underline" href={href} prefetch={false}>
            {post.title}
          </Link>
        </h2>
      )}
      {detail && post.body ? <LemmyMarkdown text={post.body} /> : null}
      {!detail && post.body ? (
        <p className="text-muted-foreground line-clamp-3 text-sm wrap-anywhere">
          {lemmyMarkdown(post.body.slice(0, 800))
            .map((span) => span.text)
            .join("")}
        </p>
      ) : null}
      <PostPreview post={post} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {detail ? (
          <span className="text-muted-foreground text-sm">Read only</span>
        ) : (
          <Button asChild variant="premium-neutral" size="sm">
            <Link href={href} prefetch={false}>
              <MessageSquare aria-hidden />
              {formatNumber(post.comments)}{" "}
              {post.comments === 1 ? "comment" : "comments"}
            </Link>
          </Button>
        )}
        <SourceLink href={post.id} />
      </div>
    </Card>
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
      <Link
        className="text-primary block text-sm font-medium wrap-anywhere hover:underline"
        href={lemmyPath("community", discussion.community.ref)}
      >
        {discussion.community.handle}
      </Link>
      <LemmyPostCard detail post={discussion.post} />
      <Card className="rounded-2xl! p-4 sm:p-5">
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
        <ol className="space-y-2">
          {discussion.comments.map((comment) => (
            <li
              key={comment.id}
              className={cn(
                "min-w-0 space-y-1.5 py-2",
                comment.depth > 0 && "border-primary/30 border-l-2 pl-3"
              )}
              style={{
                marginInlineStart: `${Math.min(comment.depth, 6) * 0.75}rem`,
              }}
            >
              {comment.depth > 0 ? (
                <span className="sr-only">Reply level {comment.depth}</span>
              ) : null}
              <Byline item={comment} />
              <LemmyMarkdown text={comment.body} />
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}
