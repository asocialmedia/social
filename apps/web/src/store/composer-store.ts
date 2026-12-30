import type { LemmyShare } from "@asm/ui/lib/lemmy-share";
import type { WorldStory } from "@asm/ui/lib/world-stories";
import { create } from "zustand";

import type { Media } from "@/lib/types";

export type ComposerMode = "post" | "gust";

// When the composer is opened from a community page, the post is published
// INTO that community. The composer banners the target and passes its id
// through to submitPost; membership is verified server-side.
export interface ComposerCommunityTarget {
  accentColor: string;
  // The community's mark. Carried so a compose trigger can show whose
  // community the post will land in rather than a generic pen icon.
  avatarUrl: string | null;
  id: string;
  name: string;
  slug: string;
}

// When the composer is opened to republish a community post onto the global
// feed, the new post carries a CommunityPostShare side row back to the source.
// The source post lives in a community; the new post does not.
export interface ComposerCommunityShareTarget {
  accentColor: string;
  communityName: string;
  communitySlug: string;
  sourcePostId: string;
}

// The post being responded to when the composer is opened as a response. The
// composer renders a full preview of the parent post and publishes with parentPostId.
export interface ComposerReplyTarget {
  externalParentUri?: string;
  externalSource?: import("@asm/protocols/contracts").ExternalPost;
  attachments?: Media[] | { id: string; type: string; url?: string }[];
  avatarUrl?: string | null;
  badge?: string | null;
  badges?: string[] | null;
  content?: string;
  createdAt?: Date | string;
  // Badged community roles of the reply target, so the composer's quoted row
  // shows the same role banners as the post it mirrors. Optional because the
  // composer is opened from several places and not all carry the full payload.
  communityMemberships?: { role: string }[] | null;
  displayName?: string;
  embeds?: unknown;
  id: string;
  isGust?: boolean;
  username: string;
}

interface ComposerState {
  lemmyShare: LemmyShare | null;
  clearLemmyShare: () => void;
  shareLemmy: (source: LemmyShare) => void;
  worldStory: WorldStory | null;
  clearWorldStory: () => void;
  shareStory: (worldStory: WorldStory) => void;
  clearCommunity: () => void;
  clearCommunityShare: () => void;
  clearReplyTo: () => void;
  closeComposer: () => void;
  community: ComposerCommunityTarget | null;
  communityShare: ComposerCommunityShareTarget | null;
  isOpen: boolean;
  mode: ComposerMode;
  openComposer: (mode?: ComposerMode, replyTo?: ComposerReplyTarget) => void;
  // Opens the composer scoped to a community (native community post). Kept
  // separate from openComposer so existing call sites stay untouched.
  openComposerInCommunity: (community: ComposerCommunityTarget) => void;
  // Opens the composer to reshare a community post onto the global feed.
  openComposerForCommunityShare: (target: ComposerCommunityShareTarget) => void;
  replyTo: ComposerReplyTarget | null;
  setMode: (mode: ComposerMode) => void;
}

export const useComposerStore = create<ComposerState>()((set) => ({
  lemmyShare: null,
  clearLemmyShare: () => set({ lemmyShare: null }),
  shareLemmy: (lemmyShare) =>
    set({
      lemmyShare,
      community: null,
      communityShare: null,
      replyTo: null,
      worldStory: null,
      isOpen: true,
      mode: "post",
    }),
  worldStory: null,
  clearWorldStory: () => set({ worldStory: null }),
  shareStory: (worldStory) =>
    set({
      lemmyShare: null,
      worldStory,
      community: null,
      communityShare: null,
      replyTo: null,
      isOpen: true,
      mode: "post",
    }),
  clearCommunity: () => set({ community: null }),
  clearCommunityShare: () => set({ communityShare: null }),
  clearReplyTo: () => set({ replyTo: null }),
  closeComposer: () =>
    set({
      community: null,
      communityShare: null,
      isOpen: false,
      lemmyShare: null,
      worldStory: null,
      replyTo: null,
    }),
  community: null,
  communityShare: null,
  isOpen: false,
  mode: "post",
  // Only an explicit mode argument switches the composer. Bare open calls
  // (sidebar "Post" button, profile compose) preserve the current mode so a
  // restored draft reopens as what it was authored as - a gust video draft
  // must never present itself as a fleet attachment after a refresh. A reply
  // target forces the fleet mode (responses are never gusts) and carries the
  // parent so the composer can banner it and publish with parentPostId.
  openComposer: (mode, replyTo) => {
    if (replyTo) {
      // Responses are always fleets; the target also carries the parent.
      set({
        community: null,
        communityShare: null,
        isOpen: true,
        mode: "post",
        lemmyShare: null,
        replyTo,
      });
      return;
    }
    set({
      community: null,
      communityShare: null,
      lemmyShare: null,
      isOpen: true,
      ...(mode ? { mode } : {}),
    });
  },
  openComposerForCommunityShare: (communityShare) =>
    set({
      community: null,
      lemmyShare: null,
      communityShare,
      isOpen: true,
      mode: "post",
      replyTo: null,
    }),
  openComposerInCommunity: (community) =>
    set({
      lemmyShare: null,
      community,
      communityShare: null,
      isOpen: true,
      mode: "post",
      replyTo: null,
    }),
  replyTo: null,
  setMode: (mode) =>
    set((state) => ({ mode: state.lemmyShare ? "post" : mode })),
}));
