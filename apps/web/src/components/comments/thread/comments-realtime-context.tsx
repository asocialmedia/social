"use client";

import type { CommentData } from "@asm/db";
import { eddieScope } from "@asm/ui/lib/eddie-outbox";
import type {
  Dispatch,
  SetStateAction,
  MutableRefObject,
  ReactNode,
} from "react";
import { createContext, useContext, useMemo, useRef, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";

import { getCommentReplyTarget } from "../composer/comment-draft-store";
import { useCommentsRealtime } from "./use-comments-realtime";
import type { LiveCommentStore } from "./use-comments-realtime";

export interface ReplyingToTarget {
  commentId?: string;
  content?: string;
  username: string;
}

export interface CommentsRealtimeValue {
  postId: string;
  version: number;
  applyCreated: (comment: CommentData) => void;
  applyDeleted: (comment: CommentData) => void;
  // Indicates that a floating mobile composer is actively mounted on this page
  hasFloatingComposer?: boolean;
  liveStoreRef: MutableRefObject<LiveCommentStore>;
  // Active reply target when replying via the mobile floating composer
  replyingTo: ReplyingToTarget | null;
  setReplyingTo: Dispatch<SetStateAction<ReplyingToTarget | null>>;
  // True while a desktop inline reply composer is open
  setReplyOpen: (open: boolean) => void;
  replyOpen: boolean;
}

const CommentsRealtimeContext = createContext<CommentsRealtimeValue | null>(
  null
);

// Remount both shared and independent stores on account or thread changes.
export function useCommentThreadScope(postId: string) {
  const { user } = useSession();
  return eddieScope({ viewerId: user?.id ?? "", postId });
}

// Shares one realtime store per post across every consumer on the page: the
// comments list, the inline composer and the mobile floating composer all
// write to the same map, so an eddie posted from any of them shows up in all of
// them without a refetch.
export function CommentsRealtimeProvider(props: {
  children: ReactNode;
  postId: string;
}) {
  const scope = useCommentThreadScope(props.postId);
  return <PostRealtimeProvider key={scope} scope={scope} {...props} />;
}

function PostRealtimeProvider({
  children,
  postId,
  scope,
}: {
  children: ReactNode;
  postId: string;
  scope: string;
}) {
  const liveStoreRef = useRef<LiveCommentStore>(new Map());
  const { applyCreated, applyDeleted, version } = useCommentsRealtime(
    postId,
    liveStoreRef
  );
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ReplyingToTarget | null>(() =>
    getCommentReplyTarget(scope)
  );

  const value = useMemo<CommentsRealtimeValue>(
    () => ({
      applyCreated,
      applyDeleted,
      postId,
      version,
      hasFloatingComposer: true,
      liveStoreRef,
      replyOpen,
      replyingTo,
      setReplyOpen,
      setReplyingTo,
    }),
    [
      applyCreated,
      applyDeleted,
      postId,
      version,
      liveStoreRef,
      replyOpen,
      replyingTo,
      setReplyOpen,
      setReplyingTo,
    ]
  );

  return (
    <CommentsRealtimeContext.Provider value={value}>
      {children}
    </CommentsRealtimeContext.Provider>
  );
}

export function useCommentsRealtimeValue(
  postId: string
): CommentsRealtimeValue | null {
  const shared = useContext(CommentsRealtimeContext);
  return shared?.postId === postId ? shared : null;
}

// The detail provider also surrounds ancestor and related cards. Only its own
// list shares the floating composer's store and stream.
export function useThreadRealtime(postId: string) {
  const shared = useCommentsRealtimeValue(postId);
  const liveStoreRef = useRef<LiveCommentStore>(new Map());
  const own = useCommentsRealtime(postId, liveStoreRef, !shared);
  return shared ?? { ...own, liveStoreRef };
}
