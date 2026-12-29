import { activeCommunityStore } from "@/features/communities/state/active-community";

import { useComposerStore } from "./composer-store";

export function openPostComposer() {
  const activeCommunity = activeCommunityStore.getState().active;
  if (activeCommunity?.canPost) {
    useComposerStore
      .getState()
      .openWithContext({ community: activeCommunity, kind: "community" });
    return;
  }
  useComposerStore.getState().open("post");
}
