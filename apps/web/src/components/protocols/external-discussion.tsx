"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalProvider,
  externalCommentPageSchema,
} from "@asm/protocols/discovery";
import type { ExternalCommentPage } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useRef } from "react";

import { useSession } from "@/app/(main)/session-provider";
import CommentInput from "@/components/comments/composer/comment-input";
import CommentItem from "@/components/comments/item/comment";
import { buildCommentTree } from "@/components/comments/thread/comment-tree";
import { CommentsThreadView } from "@/components/comments/thread/comments-thread-view";
import { externalCommentView } from "@/lib/posts/external-comment-view";

import { useExternalInteractions } from "./use-external-interactions";

export function ExternalDiscussion({
  post,
  previewHref,
}: {
  previewHref?: string;
  post: Pick<ExternalPost, "id" | "asm">;
}) {
  const { user } = useSession();

  const interaction = useExternalInteractions(post);
  const comments = useInfiniteQuery({
    getNextPageParam: (page: ExternalCommentPage) => page.cursor ?? undefined,
    initialPageParam: null as { createdAt: string; id: string } | null,
    maxPages: 20,
    queryFn: async ({ pageParam, signal }) => {
      const query = new URLSearchParams({ kind: "comments", uri: post.id });
      if (pageParam) {
        query.set("cursor", JSON.stringify(pageParam));
      }
      const response = await fetch(
        `/api/protocols/${externalProvider(post.id)}/interactions?${query}`,
        { signal }
      );
      if (!response.ok) {
        throw new Error("Couldn't load discussion");
      }
      const data: unknown = await response.json();
      return externalCommentPageSchema.parse(
        (data as { comments: unknown }).comments
      );
    },
    queryKey: ["external-discussion", post.id, user?.id ?? "guest"],
    retry: false,
    staleTime: 30_000,
  });
  return (
    <DiscussionView
      previewHref={previewHref}
      post={post}
      comments={comments}
      pending={interaction.pending}
      submit={(content, requestId, parentId) =>
        interaction.mutate({
          action: "comment",
          content,
          requestId,
          ...(parentId ? { parentId } : {}),
          uri: post.id,
        })
      }
      remove={(commentId) =>
        interaction.mutate({
          action: "delete_comment",
          commentId,
          uri: post.id,
        })
      }
    />
  );
}

export function DiscussionView({
  post,
  previewHref,
  comments,
  pending,
  submit,
  remove,
  maxLength = 1500,
}: {
  post: { id: string };
  previewHref?: string;
  comments: {
    data?: {
      pages: { items: ExternalCommentPage["items"]; partial?: boolean }[];
    };
    isPending: boolean;
    isError: boolean;
    isSuccess: boolean;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    refetch: () => Promise<unknown>;
    fetchNextPage: () => Promise<unknown>;
  };
  pending: boolean;
  submit: (
    content: string,
    requestId: string,
    parentId?: string
  ) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
  maxLength?: number;
}) {
  const requestId = useRef(crypto.randomUUID());
  const items = [
    ...new Map(
      comments.data?.pages
        .flatMap((page) => page.items)
        .map((comment) => [comment.id, comment])
    ).values(),
  ];
  const mastodon = externalProvider(post.id) === "mastodon";
  const partial = comments.data?.pages[0]?.partial;
  const upstream = items.filter((item) => item.source === "mastodon").length;
  const mapped = items.map((comment) => externalCommentView(comment, post.id));
  const tree = buildCommentTree(mapped);
  const localActions = {
    reply: mastodon
      ? async (parentId: string, content: string, key: string) => {
          const saved = await submit(content, key, parentId);
          if (saved) {
            await comments.refetch();
          }
          return saved;
        }
      : undefined,
    delete: async (commentId?: string) => {
      const ok = await remove(commentId ?? "");
      if (ok) {
        await comments.refetch();
      }
      return ok;
    },
    pending,
  };

  return (
    <CommentsThreadView
      previewHref={previewHref}
      loading={comments.isPending}
      failed={comments.isError}
      empty={comments.isSuccess && !items.length && !partial}
      onRetry={() => {
        void comments.refetch();
      }}
      pagination={
        comments.hasNextPage ? (
          <Button
            className="mx-auto block"
            disabled={comments.isFetchingNextPage}
            variant="link"
            onClick={() => {
              void comments.fetchNextPage();
            }}
          >
            Load more eddies
          </Button>
        ) : null
      }
      composer={
        <>
          <CommentInput
            applyCreated={() => {
              void comments.refetch();
            }}
            post={post}
            controller={{
              maxLength,
              pending,
              submit: async (content) => {
                const saved = await submit(content, requestId.current);
                if (saved) {
                  requestId.current = crypto.randomUUID();
                  await comments.refetch();
                }
                return saved;
              },
            }}
          />
          {mastodon && (
            <div className="text-muted-foreground px-1 text-sm">
              {upstream
                ? `${upstream} public ${upstream === 1 ? "reply" : "replies"} from Mastodon · Use the heart to reply on Mastodon`
                : "Only eligible public replies from Mastodon appear here."}{" "}
              Eddies stay on asocialmedia.
              {partial && (
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => {
                    void comments.refetch();
                  }}
                >
                  Retry missing replies
                </Button>
              )}
            </div>
          )}
        </>
      }
    >
      {tree.map((node, index) => (
        <CommentItem
          applyCreated={() => {
            void comments.refetch();
          }}
          applyDeleted={() => {
            void comments.refetch();
          }}
          isLast={index === tree.length - 1}
          key={node.comment.id}
          localActions={localActions}
          node={node}
          post={post}
        />
      ))}
    </CommentsThreadView>
  );
}
