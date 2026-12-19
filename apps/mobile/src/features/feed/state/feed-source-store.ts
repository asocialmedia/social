import type { FeedSource } from "@asm/protocols/discovery";
import * as SecureStore from "expo-secure-store";
import { create } from "zustand";

import { selectBackgroundFeed } from "./background-head";
import { createSourcePersistence } from "./source-persistence";

const EMPTY = new Set<string>();

export const useFeedSourceStore = create<{
  excluded: Record<string, ReadonlySet<string>>;
  exclude: (viewer: string, key: string, hidden: boolean) => void;
  source: FeedSource;
  setSource: (source: FeedSource) => void;
}>()((set) => ({
  exclude: (viewer, key, hidden) =>
    set((state) => {
      const next = new Set(state.excluded[viewer] ?? EMPTY);
      if (hidden) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return { excluded: { ...state.excluded, [viewer]: next } };
    }),
  excluded: {},
  setSource: (source) => {
    void persistence.select(source);
    set({ source });
    if (source === "bluesky") {
      selectBackgroundFeed(null);
    }
  },
  source: "all",
}));

export function useExternalExclusions(viewer: string) {
  return useFeedSourceStore((state) => state.excluded[viewer] ?? EMPTY);
}

const persistence = createSourcePersistence(
  () => SecureStore.getItemAsync("feed-source-v1"),
  (source) => SecureStore.setItemAsync("feed-source-v1", source),
  (source) => {
    useFeedSourceStore.setState({ source });
    if (source === "bluesky") {
      selectBackgroundFeed(null);
    }
  }
);

export const hydrateFeedSource = persistence.hydrate;
