"use client";

import { lemmyPath } from "@asm/protocols/contracts";
import type { LemmyPost } from "@asm/protocols/contracts";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useInView } from "react-intersection-observer";

import UserAvatar from "@/components/layouts/user/user-avatar";
import { formatNumber } from "@/lib/utils";

import { useLemmyPreview } from "./queries";

interface PreviewProps {
  post: LemmyPost;
  matureCommunity: boolean;
}

function TopComments({ post, matureCommunity }: PreviewProps) {
  const comments = useLemmyPreview(
    post.ref,
    post.id,
    matureCommunity || post.nsfw
  );
  if (!comments.length) {
    return null;
  }
  return (
    <Link
      className="border-border/60 block space-y-2.5 border-t pt-3 no-underline"
      href={lemmyPath("post", post.ref)}
      prefetch={false}
    >
      <span className="text-muted-foreground block text-xs font-semibold">
        Top comments
      </span>
      {comments.map((comment) => (
        <div className="flex min-w-0 items-start gap-2" key={comment.id}>
          <UserAvatar seed={comment.author} className="size-6 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs">
              <bdi className="text-foreground truncate font-semibold">
                {comment.author}
              </bdi>
              <span className="text-muted-foreground shrink-0 tabular-nums">
                · {formatNumber(comment.score)}{" "}
                {comment.score === 1 ? "point" : "points"}
              </span>
            </div>
            <p className="text-foreground/90 mt-0.5 line-clamp-2 text-[13px] leading-5 wrap-anywhere">
              {comment.body}
            </p>
          </div>
        </div>
      ))}
    </Link>
  );
}

// Wait for the end of a card to settle near the viewport. Keep loaded previews
// in place while scrolling back so the feed doesn't jump or fetch them again.
export function LemmyCommentPeek(props: PreviewProps) {
  const { ref, inView } = useInView({
    rootMargin: "96px 0px",
    fallbackInView: false,
  });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready || !inView) {
      return;
    }
    const timer = setTimeout(() => setReady(true), 250);
    return () => clearTimeout(timer);
  }, [inView, ready]);
  return ready ? (
    <TopComments {...props} />
  ) : (
    <span aria-hidden ref={ref} className="block h-px" />
  );
}
