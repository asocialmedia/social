"use client";

import { clientLog } from "@asm/config/debug";
import type { CommentData, PostData } from "@asm/db";
import { firstEddieChange } from "@asm/ui/lib/eddie-outbox";
import { eddieSessionSignal } from "@asm/ui/lib/eddie-session";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { MessageCirclePlus, MessageCircleX } from "lucide-react";
import { createElement } from "react";

import { useToast } from "@/lib/gooey-toast";
import { applyCommentCountDeltaToCaches } from "@/lib/posts/cache-sync";

import { eddieReceipts } from "../thread/use-comments-realtime";
import { deleteComment, submitComment } from "./actions";

interface SubmitCommentInput {
  expectedViewerId: string;
  content: string;
  mediaIds?: string[];
  parentId?: string;
  post: PostData;
}

// Keeps the post's comment count across all cached feeds, grids, and detail pages
// in sync without refetching. Soft-deleting a comment with replies still removes
// it from the count because a removed eddie is no longer a comment.
function bumpCommentCount(
  queryClient: ReturnType<typeof useQueryClient>,
  postId: string,
  delta: number
) {
  applyCommentCountDeltaToCaches(queryClient, postId, delta);
}

export function useSubmitCommentMutation(
  postId: string,
  applyCreated: (comment: CommentData) => void
) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async (input: SubmitCommentInput) =>
      await eddieReceipts.publish(
        {
          mediaId: input.mediaIds?.[0],
          postId,
          viewerId: input.expectedViewerId,
          parentId: input.parentId,
        },
        (submissionId) => submitComment({ ...input, submissionId })
      ),
    onError(error, input) {
      if (eddieSessionSignal(input.expectedViewerId).aborted) {
        return;
      }
      clientLog.error(error);
      toast({
        description: "Couldn't post your eddie, give it another try?",
        variant: "destructive",
      });
    },
    onSuccess: (newComment, input) => {
      if (eddieSessionSignal(input.expectedViewerId).aborted) {
        return;
      }
      applyCreated(newComment);

      // Reconcile any in-flight server pages with the new comment and drop
      // stale refetch results.
      const queryKey: QueryKey = ["comments", postId];
      queryClient.invalidateQueries({ queryKey });

      if (firstEddieChange(newComment.id, 1)) {
        bumpCommentCount(queryClient, postId, 1);
      }

      toast({
        description: "Your eddie is live, nice one!",
        icon: createElement(MessageCirclePlus, {
          color: "#ff7a00",
          fill: "#ff7a00",
        } as never),
        styles: { badge: "message-only" },
        title: "Eddie Created",
      });
    },
  });

  return mutation;
}

export function useDeleteCommentMutation(
  applyDeleted: (comment: CommentData) => void
) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: deleteComment,
    onError(error) {
      clientLog.error(error);
      toast({
        description: "Couldn't delete your eddie, try again?",
        variant: "destructive",
      });
    },
    onSuccess: (deletedComment) => {
      applyDeleted(deletedComment);
      if (firstEddieChange(deletedComment.id, -1)) {
        bumpCommentCount(queryClient, deletedComment.postId, -1);
      }

      toast({
        description: "Your eddie is gone",
        icon: createElement(MessageCircleX),
        title: "Eddie Deleted",
      });
    },
  });

  return mutation;
}
