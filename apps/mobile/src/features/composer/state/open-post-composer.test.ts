import { afterEach, expect, mock, test } from "bun:test";

import { activeCommunityStore } from "@/features/communities/state/active-community";

mock.module("@/features/media-upload/state/attachment-store", () => ({
  hydrateAttachmentDrafts: () => Promise.resolve({ gustVideo: null }),
}));
mock.module("@/lib/interaction/haptics", () => ({ haptic: mock() }));

const { useComposerStore } = await import("./composer-store");
const { openPostComposer } = await import("./open-post-composer");

afterEach(() => {
  activeCommunityStore.getState().clear("art");
  useComposerStore.getState().close();
  useComposerStore.getState().clearDraft();
});

test("Create Post opens the floating editor in the current writable community", () => {
  activeCommunityStore
    .getState()
    .set({ slug: "art", id: "art-id", canPost: true });
  openPostComposer();
  const state = useComposerStore.getState();
  expect(state.isOpen).toBe(true);
  expect(state.mode).toBe("post");
  expect(state.draft.communityId).toBe("art-id");
  expect(state.draft.communitySlug).toBe("art");
});

test("Create Post opens a global draft in a read-only community", () => {
  activeCommunityStore
    .getState()
    .set({ slug: "art", id: "art-id", canPost: false });
  openPostComposer();
  const state = useComposerStore.getState();
  expect(state.isOpen).toBe(true);
  expect(state.mode).toBe("post");
  expect(state.draft.communityId).toBeUndefined();
});
