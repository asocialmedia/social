"use client";

import type { CommentData, PostData } from "@asm/db";
import {
  eddieScope,
  sendEddieOnce,
  useSendingEddie,
} from "@asm/ui/lib/eddie-outbox";
import { eddieSessionSignal } from "@asm/ui/lib/eddie-session";
import { create } from "zustand";

import { watchPublished } from "@/lib/media/watch-published";

import { useSubmitCommentMutation } from "../data/mutations";
import {
  getCommentDraft,
  clearCommentDraft,
  saveCommentDraft,
} from "./comment-draft-store";
import type { CommentDraft } from "./comment-draft-store";
import { useCommentAttachments } from "./use-comment-attachments";

const useDrafts = create<Record<string, string>>(() => ({}));

function clearStoredDraft(scope: string) {
  const { [scope]: _sent, ...rest } = useDrafts.getState();
  useDrafts.setState(rest, true);
}

export function useCommentSender({
  postId,
  viewerId,
  parentId,
  replyingTo,
  applyCreated,
}: {
  postId: string;
  viewerId: string;
  parentId?: string;
  replyingTo?: CommentDraft["replyingTo"];
  applyCreated: (comment: CommentData) => void;
}) {
  const destination = { postId, viewerId, parentId };
  const scope = eddieScope(destination);
  const draftId = eddieScope({ viewerId, postId });
  const input =
    useDrafts((state) => state[scope]) ??
    getCommentDraft(draftId, parentId)?.content ??
    "";
  const media = useCommentAttachments(scope, viewerId);
  const pending = useSendingEddie(scope);
  const mutation = useSubmitCommentMutation(postId, applyCreated);
  function setInput(content: string) {
    useDrafts.setState({ [scope]: content });
    saveCommentDraft(draftId, { parentId, content, replyingTo });
  }
  function clear() {
    clearStoredDraft(scope);
    clearCommentDraft(draftId, parentId);
  }
  async function send(post: PostData) {
    const signal = eddieSessionSignal(viewerId);
    if (signal.aborted) {
      return null;
    }
    const content = input.trim();
    try {
      return await sendEddieOnce(
        { ...destination, content, preview: media.attachments[0]?.objectUrl },
        media.prepare,
        async (mediaIds) => {
          if (signal.aborted) {
            throw new Error("Account changed");
          }
          const created = await mutation.mutateAsync({
            expectedViewerId: viewerId,
            content,
            mediaIds,
            parentId,
            post,
          });
          media.published();
          for (const id of mediaIds) {
            void watchPublished(id);
          }
          if ((useDrafts.getState()[scope] ?? input) === input) {
            clear();
          }
          return created;
        }
      );
    } catch {
      // Both failure paths already show their specific error. Keep all draft
      // data until the upload and comment have both been acknowledged.
      return null;
    }
  }
  return { ...media, scope, pending, input, setInput, clear, send };
}
