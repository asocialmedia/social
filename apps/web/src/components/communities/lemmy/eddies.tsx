"use client";

import { lemmyReplyTree } from "@asm/protocols/contracts";
import type { LemmyReplyNode, LemmyDiscussion } from "@asm/protocols/contracts";

import { CommentAvatarFallback } from "@/components/comments/composer/comment-attachments";
import { EddieView } from "@/components/comments/item/eddie-view";
import { CommentsThreadView } from "@/components/comments/thread/comments-thread-view";
import { formatNumber } from "@/lib/utils";
import { getDefaultAvatar } from "@/lib/utils/image-url";

import { LemmyMarkdown } from "./markdown";

function LemmyReplies({ items }: { items: LemmyReplyNode[] }) {
  return items.map(({ comment, replies }, index) => (
    <EddieView
      key={comment.id}
      depth={comment.depth}
      isLast={index === items.length - 1}
      collapsible
      avatar={
        <CommentAvatarFallback
          className="relative z-10 h-10 w-10"
          src={getDefaultAvatar(comment.author)}
        />
      }
      author={
        <>
          {comment.depth > 0 && (
            <span className="sr-only">Reply level {comment.depth}</span>
          )}
          <bdi
            className="text-foreground truncate font-semibold"
            title={comment.author}
          >
            {comment.author}
          </bdi>
        </>
      }
      createdAt={comment.published}
      replies={replies.length > 0 && <LemmyReplies items={replies} />}
    >
      <LemmyMarkdown text={comment.body} />
      <span className="text-muted-foreground mr-4 text-xs tabular-nums">
        {formatNumber(comment.score)} {comment.score === 1 ? "point" : "points"}
      </span>
    </EddieView>
  ));
}

export function LemmyEddies({
  comments,
}: {
  comments: LemmyDiscussion["comments"];
}) {
  const items = lemmyReplyTree(comments);
  if (!items.length) {
    return null;
  }
  return (
    <CommentsThreadView
      label="Replies on Lemmy"
      loading={false}
      failed={false}
      empty={false}
      composer={null}
    >
      <LemmyReplies items={items} />
    </CommentsThreadView>
  );
}
