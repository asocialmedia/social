// Comment pages for a Bluesky post's asocialmedia discussion, for surfaces
// that do not already load the post detail (the gust eddies sheet). Mirrors
// web ExternalDiscussion's infinite query: head page, cursor pages deduped
// by id, refetch after a mutation, and a retry on failure.
import type { ExternalComment } from "@asm/protocols/discovery";
import { useCallback, useEffect, useRef, useState } from "react";

import { mergeExternalComments } from "../lib/external-comments";
import { readExternalDiscussion } from "../lib/external-interactions";
import type { VoteInfo } from "../lib/feed-api";

type Cursor = { createdAt: string; id: string } | null;

export function useExternalDiscussion(
  uri: string,
  enabled = true,
  revision = 0
) {
  const [comments, setComments] = useState<ExternalComment[]>([]);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [status, setStatus] = useState<"error" | "loading" | "ready">(
    "loading"
  );
  const [partial, setPartial] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const generation = useRef(0);
  const [pageFailed, setPageFailed] = useState(false);
  const requested = useRef(new Set<string>());

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      generation.current += 1;
      requested.current.clear();
      setPageFailed(false);
      setLoadingMore(false);
      const { current } = generation;
      try {
        const page = await readExternalDiscussion(uri, undefined, signal);
        if (signal?.aborted || current !== generation.current) {
          return;
        }
        setPartial(Boolean(page.partial));
        setComments(page.comments.items);
        setCursor(page.comments.cursor ?? null);
        setStatus("ready");
      } catch {
        if (!signal?.aborted && current === generation.current) {
          setStatus("error");
        }
      }
    },
    [uri]
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        void reload(controller.signal);
      }
    });
    return () => controller.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A remote change invalidates the discussion.
  }, [reload, enabled, revision]);

  const loadMore = async () => {
    if (
      !enabled ||
      !cursor ||
      loadingMore ||
      requested.current.has(cursor.id)
    ) {
      return;
    }
    setPageFailed(false);
    requested.current.add(cursor.id);
    setLoadingMore(true);
    const { current } = generation;
    try {
      const page = await readExternalDiscussion(uri, cursor);
      if (current === generation.current) {
        setComments((existing) =>
          mergeExternalComments(existing, page.comments.items)
        );
        const next = page.comments.cursor;
        setCursor(next && !requested.current.has(next.id) ? next : null);
      }
    } catch {
      if (current === generation.current) {
        requested.current.delete(cursor.id);
        setPageFailed(true);
      }
    }
    if (current === generation.current) {
      setLoadingMore(false);
    }
  };

  const retry = () => {
    setStatus("loading");
    void reload();
  };

  return {
    handleVoteConfirmed: (commentId: string, vote: VoteInfo) => {
      setComments((existing) =>
        existing.map((comment) =>
          comment.id === commentId
            ? { ...comment, aura: vote.aura, userVote: vote.userVote }
            : comment
        )
      );
    },
    partial,
    comments,
    hasMore: cursor !== null,
    loadMore,
    loadingMore,
    pageFailed,
    reload: () => reload(),
    retry,
    status,
  };
}
