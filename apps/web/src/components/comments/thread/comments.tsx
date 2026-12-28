"use client";

import type { CommentsPage, PostData } from "@asm/db";
import { usePendingEddies } from "@asm/ui/lib/eddie-outbox";
import { Button } from "@asm/ui/shadui/button";
import { useInfiniteQuery } from "@tanstack/react-query";
import Image from "next/image";
import { useCallback, useRef } from "react";

import { useSession } from "@/app/(main)/session-provider";
import kyInstance from "@/lib/ky";

import CommentInput from "../composer/comment-input";
import CommentItem from "../item/comment";
import { buildCommentTree, mergeCommentsWithLive } from "./comment-tree";
import { useCommentsRealtimeValue } from "./comments-realtime-context";
import { CommentsThreadView } from "./comments-thread-view";
import { useCommentsRealtime } from "./use-comments-realtime";
import type { LiveCommentStore } from "./use-comments-realtime";

interface CommentsProps {
  // Hides the top-level composer on mobile when a floating editor already
  // handles it (post detail page); reply composers stay available.
  hideComposerOnMobile?: boolean;
  post: PostData;
  reels?: boolean;
}

export default function Comments({
  hideComposerOnMobile = false,
  post,
  reels = false,
}: CommentsProps) {
  const shared = useCommentsRealtimeValue();

  // Without a provider (e.g. the feed dialog), the list owns its own realtime
  // store; inside a provider the shared store is used so every composer on the
  // page folds into the same thread (and only one SSE connection is opened).
  const ownStoreRef = useRef<LiveCommentStore>(new Map());
  const ownRealtime = useCommentsRealtime(post.id, ownStoreRef, !shared);

  const applyCreated = shared?.applyCreated ?? ownRealtime.applyCreated;
  const applyDeleted = shared?.applyDeleted ?? ownRealtime.applyDeleted;
  const liveVersion = shared?.version ?? ownRealtime.version;
  const liveStoreRef = shared?.liveStoreRef ?? ownStoreRef;

  const { data, fetchNextPage, hasNextPage, isFetching, status, refetch } =
    useInfiniteQuery({
      getNextPageParam: (firstPage) => firstPage.previousCursor,
      initialPageParam: null as string | null,
      queryFn: ({ pageParam }: { pageParam: string | null }) =>
        kyInstance
          .get(
            `/api/posts/${post.id}/comments`,
            pageParam ? { searchParams: { cursor: pageParam } } : {}
          )
          .json<CommentsPage>(),
      queryKey: ["comments", post.id],
      refetchInterval: 8000,
      refetchIntervalInBackground: false,
      select: (commentsData) => {
        const pages = [...commentsData.pages].toReversed();
        const serverComments = pages.flatMap((page) => page.comments);
        return liveVersion
          ? mergeCommentsWithLive(serverComments, liveStoreRef.current)
          : serverComments;
      },
    });

  const { user } = useSession();
  const comments = data ?? [];
  const pending = usePendingEddies(user?.id, post.id, comments);
  const tree = buildCommentTree(comments);

  const handleLoadPrevious = useCallback(() => {
    fetchNextPage();
  }, [fetchNextPage]);

  return (
    <CommentsThreadView
      loading={status === "pending" && !pending.length}
      failed={status === "error"}
      empty={status === "success" && !tree.length && !pending.length}
      onRetry={() => {
        void refetch();
      }}
      composer={
        <CommentInput
          applyCreated={applyCreated}
          hideOnMobile={hideComposerOnMobile}
          post={post}
          reels={reels}
        />
      }
      pagination={
        hasNextPage ? (
          <Button
            className="mx-auto block"
            disabled={isFetching}
            onClick={handleLoadPrevious}
            variant="link"
          >
            Load previous eddies
          </Button>
        ) : null
      }
    >
      {pending.map(([scope, draft]) => (
        <div key={scope} className="space-y-2 py-3">
          <output className="text-muted-foreground text-sm">
            {draft.parentId ? "You · Sending reply…" : "You · Sending…"}
          </output>
          {draft.content ? (
            <p className="text-[15px] break-words whitespace-pre-wrap">
              {draft.content}
            </p>
          ) : null}
          {draft.preview ? (
            <Image
              src={draft.preview}
              alt="Sending Eddie attachment"
              loading="eager"
              width={384}
              height={288}
              unoptimized
              className="max-h-72 w-auto rounded-lg object-contain"
            />
          ) : null}
        </div>
      ))}
      {tree.map((node) => (
        <CommentItem
          applyCreated={applyCreated}
          applyDeleted={applyDeleted}
          key={node.comment.id}
          node={node}
          post={post}
        />
      ))}
    </CommentsThreadView>
  );
}
