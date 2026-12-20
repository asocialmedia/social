import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { bookmarkChanged } from "@/features/bookmarks/lib/bookmark-changes";
import { haptic } from "@/lib/interaction/haptics";
// React binding for the engagement store. One hook backs every surface that
// shows a post's own vote and bookmark, so a feed card, the detail screen, the
// media viewer, the explore grid and a gust card all read and write one value.
//
// The mount-time fetches this replaces are gone: components render whatever the
// payload already resolved, and only an explicit `refresh` (or a mutation
// result) touches the network. That is what took a feed page from ~50 requests
// to zero.
import { logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useConnectivity } from "@/lib/network/connectivity";
import { enqueue } from "@/lib/offline/queue";

import { engagementStore, normalizeEngagement } from "../lib/engagement-store";
import type { PostEngagement } from "../lib/engagement-store";
import { submitBookmark, submitVote } from "../lib/feed-api";
import type { ApiCallOptions, VoteInfo } from "../lib/feed-api";
import { MutationGenerations } from "../lib/mutation-generations";

export interface UsePostEngagementOptions {
  // The post's aura from the payload, used until the store has an answer. Leave
  // undefined when the caller does not own the vote fields (the bookmark
  // toggle), so seeding it cannot reset another component's values.
  aura?: number;
  // Set when the vote targets a comment eddie rather than the post. Eddie rows
  // carry their vote in props and never re-read it, exactly as before.
  commentId?: string;
  // Whether the payload says this viewer already bookmarked the post.
  initialBookmarked?: boolean;
  postId: string;
  // The viewer's own vote from the payload.
  userVote?: number;
  // The signed-in viewer, or null for a guest. Guests hold no server state.
  viewerId: string | null;
}

export interface PostEngagementActions {
  // The value to render right now.
  engagement: PostEngagement;
  // Applies a confirmed value without a request (already known server-side).
  publish: (value: Partial<PostEngagement>) => void;
  // Explicit re-read. Deduplicated and gated by the store's stale window.
  refresh: () => Promise<void>;
  // Optimistically toggles the bookmark, rolls back on error.
  toggleBookmark: () => Promise<void>;
  // Optimistically casts a vote, reconciles on success, rolls back on error.
  // Resolves to the server's confirmed vote so the caller can announce it, or
  // `null` when a newer vote superseded this one and the result is stale.
  vote: (value: 1 | -1) => Promise<VoteInfo | null>;
}

async function requestContext(): Promise<ApiCallOptions> {
  return { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function usePostEngagement({
  aura,
  commentId,
  initialBookmarked,
  postId,
  userVote,
  viewerId,
}: UsePostEngagementOptions): PostEngagementActions {
  // Only the fields this caller actually resolved. Undefined fields are left
  // alone by the store, so a bookmark toggle mounting beside a vote cluster
  // cannot reset the vote it never knew about.
  const owned = useMemo<Partial<PostEngagement>>(() => {
    const value: Partial<PostEngagement> = {};
    if (aura !== undefined) {
      value.aura = aura;
    }
    if (userVote !== undefined) {
      value.userVote = userVote;
    }
    if (initialBookmarked !== undefined) {
      value.isBookmarkedByUser = initialBookmarked;
    }
    return value;
  }, [aura, initialBookmarked, userVote]);
  const fallback = useMemo<PostEngagement>(
    () => normalizeEngagement(owned),
    [owned]
  );
  const key = postId;
  // Guests hold no server state, and eddie rows carry their vote in props, so
  // neither subscribes to the store.
  const canPersist = Boolean(viewerId) && !commentId;

  // Recycled cards and eddie rows must use the new item's vote on first paint.
  const [local, setLocal] = useState<{
    key: string;
    engagement: PostEngagement;
  } | null>(null);
  useEffect(() => {
    if (canPersist) {
      return;
    }
    // oxlint-disable-next-line react/set-state-in-effect -- prop sync for reused comment rows, not derivable during render
    setLocal({ engagement: fallback, key });
  }, [canPersist, fallback, key]);

  const subscribe = useCallback(
    (listener: () => void) =>
      canPersist
        ? engagementStore.subscribe(listener)
        : () => {
            // No store to subscribe to when persistence is off.
          },
    [canPersist]
  );
  const getSnapshot = useCallback(() => {
    if (canPersist) {
      return engagementStore.read(key, fallback);
    }
    return local?.key === key ? local.engagement : fallback;
  }, [canPersist, fallback, key, local]);

  const engagement = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // Seeds run from an effect, not during render: the store notifies its
  // subscribers, and notifying mid-render would re-enter these components.
  // Re-seeding is deliberate: a fresh feed page for the same post is new
  // server truth, and the merge preserves fields this caller does not own.
  useEffect(() => {
    if (!canPersist) {
      return;
    }
    engagementStore.seed(key, owned);
  }, [canPersist, key, owned]);

  const publish = useCallback(
    (value: Partial<PostEngagement>) => {
      if (canPersist) {
        engagementStore.set(key, { ...getSnapshot(), ...value });
        return;
      }
      setLocal({ engagement: { ...getSnapshot(), ...value }, key });
    },
    [canPersist, getSnapshot, key]
  );

  const refresh = useCallback(async () => {
    if (!viewerId) {
      return;
    }
    try {
      await engagementStore.refresh(key, await requestContext());
    } catch (error) {
      logWarn("engagement.refresh_failed", {
        postId: key,
        reason: reason(error),
      });
    }
  }, [key, viewerId]);

  // Rapid taps resolve out of order, so only the latest tap's response or
  // rollback may settle state. Votes and bookmarks hold separate generations
  // (see mutation-generations): one shared counter let a bookmark error
  // after an intervening vote return silently without rolling back.
  const generationsRef = useRef<MutationGenerations | null>(null);
  if (generationsRef.current === null) {
    generationsRef.current = new MutationGenerations();
  }
  const generations = generationsRef.current;

  const vote = useCallback(
    async (value: 1 | -1) => {
      const generation = generations.begin("vote");
      const previous = getSnapshot();
      const toggleOff = previous.userVote === value;
      const target = toggleOff ? 0 : value;
      // Optimistic: +-1 per vote delta, like web calculateVoteChange.
      const optimistic = {
        ...previous,
        aura: previous.aura + (target - previous.userVote),
        userVote: target,
      };
      haptic();
      publish(optimistic);
      try {
        if (viewerId && useConnectivity.getState().offline) {
          enqueue(viewerId, { kind: "vote", postId, value: target, commentId });
          return null;
        }
        const info = await submitVote(
          postId,
          target,
          toggleOff,
          await requestContext(),
          commentId
        );
        if (!generations.isCurrent("vote", generation)) {
          // A newer vote superseded this one, so this result is stale and the
          // caller must not announce it. `null` distinguishes that from a real
          // vote landing, which `VoteCluster` turns into a toast.
          return null;
        }
        publish({ aura: info.aura, userVote: info.userVote });
        return info;
      } catch (error) {
        if (!generations.isCurrent("vote", generation)) {
          return null;
        }
        haptic("error");
        publish(previous);
        logWarn("engagement.vote_failed", {
          postId: key,
          reason: reason(error),
        });
        throw error;
      }
    },
    [viewerId, commentId, generations, getSnapshot, key, postId, publish]
  );

  const toggleBookmark = useCallback(async () => {
    const generation = generations.begin("bookmark");
    const previous = getSnapshot();
    const next = !previous.isBookmarkedByUser;
    haptic();
    publish({ ...previous, isBookmarkedByUser: next });
    try {
      if (viewerId && useConnectivity.getState().offline) {
        enqueue(viewerId, { kind: "bookmark", postId, save: next });
        return;
      }
      await submitBookmark(postId, next, await requestContext());
      if (viewerId && generations.isCurrent("bookmark", generation)) {
        bookmarkChanged(viewerId, postId, next);
      }
    } catch (error) {
      if (!generations.isCurrent("bookmark", generation)) {
        return;
      }
      haptic("error");
      publish(previous);
      logWarn("engagement.bookmark_failed", {
        postId: key,
        reason: reason(error),
      });
      throw error;
    }
  }, [viewerId, generations, key, postId, publish, getSnapshot]);

  return { engagement, publish, refresh, toggleBookmark, vote };
}
