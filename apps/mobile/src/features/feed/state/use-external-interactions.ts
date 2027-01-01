// oxlint-disable react/todo -- Async mutations release request guards in finally, including failed requests.
import type { ExternalPost } from "@asm/protocols/contracts";
import type { ExternalMutation } from "@asm/protocols/discovery";
import { externalStateSchema, mastodonPostId } from "@asm/protocols/discovery";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { create } from "zustand";

import { toast } from "@/components/feedback/toast";
import { useSessionContext } from "@/features/auth/state/session";
import { bookmarkChanged } from "@/features/bookmarks/lib/bookmark-changes";
import { invalidateProtocolResources } from "@/features/network/state/use-protocol-resource";

import { externalEngagementFeedback } from "../lib/engagement-feedback";
import { mutateExternal } from "../lib/external-interactions";

type ExternalState = NonNullable<ExternalPost["asm"]>;
const EMPTY_STATE: ExternalState = {
  amplifications: 0,
  amplified: false,
  bookmarked: false,
  comments: 0,
  responses: 0,
};
// Mounting a window of cards must not broadcast a store update per card.
// Keep payloads as fallbacks for responses written from the composer.
// Recycling can remount an older payload after a mutation or a detail read.
// Only a newly received object may reconcile the shared action state.
const appliedPayloads = new WeakMap<ExternalState, string>();
const initialStates = new Map<string, ExternalState>();
const useExternalStates = create<{
  values: Record<string, ExternalState>;
  update: (key: string, value: ExternalState) => void;
}>((set) => ({
  update: (key, value) =>
    set((store) => ({
      values: Object.fromEntries([
        ...Object.entries(store.values)
          .filter(([existing]) => existing !== key)
          .slice(-999),
        [key, value],
      ]),
    })),
  values: {},
}));

// Several controls subscribe to one mounted object. One bounded local read
// updates every instance without rebuilding a paginated feed.
const mounted = new Map<string, Map<string, number>>();
export function mountedMastodonPosts(viewer: string) {
  return [...(mounted.get(viewer)?.keys() ?? [])].slice(-20);
}
export function applyMastodonStates(
  viewer: string,
  requested: string[],
  data: unknown
) {
  const parsed = z
    .object({
      viewer: z.literal(viewer),
      states: z.record(mastodonPostId, externalStateSchema),
    })
    .safeParse(data);
  if (!parsed.success) {
    return false;
  }
  for (const uri of requested) {
    const next = parsed.data.states[uri];
    if (next && mounted.get(viewer)?.has(uri)) {
      useExternalStates.getState().update(`${viewer}:${uri}`, next);
    }
  }
  return true;
}
export function recordExternalResponse(uri: string, viewer: string) {
  const key = `${viewer}:${uri}`;
  invalidateProtocolResources(`external-responses:${viewer}:${uri}`);
  const store = useExternalStates.getState();
  const previous = store.values[key] ?? initialStates.get(key) ?? EMPTY_STATE;
  store.update(key, { ...previous, responses: (previous.responses ?? 0) + 1 });
}

export function useExternalInteractions(
  post: Pick<ExternalPost, "id" | "asm">
) {
  const { user } = useSessionContext();
  const router = useRouter();
  const key = `${user?.id ?? "guest"}:${post.id}`;
  const viewer = user?.id;
  const { id } = post;
  useEffect(() => {
    if (
      !viewer ||
      !id.startsWith("https://") ||
      !mastodonPostId.safeParse(id).success
    ) {
      return;
    }
    const entries = mounted.get(viewer) ?? new Map<string, number>();
    mounted.set(viewer, entries);
    entries.set(id, (entries.get(id) ?? 0) + 1);
    return () => {
      const remaining = (entries.get(id) ?? 1) - 1;
      if (remaining) {
        entries.set(id, remaining);
      } else {
        entries.delete(id);
      }
      if (!entries.size) {
        mounted.delete(viewer);
      }
    };
  }, [viewer, id]);
  const stored = useExternalStates((store) => store.values[key]);
  const update = useExternalStates((store) => store.update);
  const state = stored ?? post.asm ?? EMPTY_STATE;
  useEffect(() => {
    if (!post.asm || appliedPayloads.get(post.asm) === key) {
      return;
    }
    appliedPayloads.set(post.asm, key);
    const current = useExternalStates.getState().values[key];
    if (
      current &&
      (current.amplifications !== post.asm.amplifications ||
        current.amplified !== post.asm.amplified ||
        current.bookmarked !== post.asm.bookmarked ||
        current.comments !== post.asm.comments ||
        (current.responses ?? 0) !== (post.asm.responses ?? 0))
    ) {
      update(key, post.asm);
    }
    initialStates.delete(key);
    initialStates.set(key, post.asm);
    if (initialStates.size > 1000) {
      const oldest = initialStates.keys().next().value;
      if (oldest !== undefined) {
        initialStates.delete(oldest);
      }
    }
  }, [key, post.asm, update]);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const mutate = async (input: ExternalMutation) => {
    if (!user) {
      router.push("/(auth)/login");
      return false;
    }
    if (busy.current) {
      return false;
    }
    busy.current = true;
    setPending(true);
    try {
      const next = await mutateExternal(input);
      update(key, next);
      invalidateProtocolResources(`external-responses:${user.id}:${post.id}`);
      if (input.action === "bookmark") {
        bookmarkChanged(user.id, post.id, next.bookmarked);
      }
      if (next.upstream === "failed") {
        toast({
          button: { onClick: () => mutate(input), title: "Retry" },
          description: "Retry or reconnect Bluesky in Account settings.",
          title: "Saved in asocialmedia; Bluesky sync failed",
        });
      }
      const feedback = externalEngagementFeedback(input.action, next);
      if (feedback) {
        toast(feedback);
      }
      return true;
    } catch (error) {
      toast({
        title:
          error instanceof Error
            ? error.message
            : "Couldn't save. Please try again.",
        variant: "destructive",
      });
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  return { mutate, pending, state };
}
