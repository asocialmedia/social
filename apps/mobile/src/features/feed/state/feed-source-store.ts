import { includesNativeSource } from "@asm/protocols/discovery";
import type { FeedSource } from "@asm/protocols/discovery";
import * as SecureStore from "expo-secure-store";
import { useMemo } from "react";
import { create } from "zustand";

import { selectBackgroundFeed } from "./background-head";
import { effectiveExclusions } from "./effective-exclusions";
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
    if (!includesNativeSource(source)) {
      selectBackgroundFeed(null);
    }
  },
  source: "all",
}));

export function useExternalExclusions(viewer: string) {
  const excluded = useFeedSourceStore(
    (state) => state.excluded[viewer] ?? EMPTY
  );
  return useMemo(() => effectiveExclusions(excluded), [excluded]);
}

const persistence = createSourcePersistence(
  () => SecureStore.getItemAsync("feed-source-v1"),
  (source) => SecureStore.setItemAsync("feed-source-v1", source),
  (source) => {
    useFeedSourceStore.setState({ source });
    if (!includesNativeSource(source)) {
      selectBackgroundFeed(null);
    }
  }
);

export const hydrateFeedSource = persistence.hydrate;
