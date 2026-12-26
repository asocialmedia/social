"use client";

import { useState, useSyncExternalStore } from "react";

import { collectionEnabled, subscribePrivacy } from "@/lib/privacy-preferences";

const onlineSearch = () => collectionEnabled("onlineChatSearch");

// A preference change in another tab can narrow a live search. Never widen it
// until both the input and any delayed copy of the query have cleared.
export function useOnlineChatSearch(hasQuery: boolean) {
  const allowed = useSyncExternalStore(
    subscribePrivacy,
    onlineSearch,
    () => !hasQuery
  );
  const [localQuery, setLocalQuery] = useState(false);
  const keepLocal = hasQuery && (!allowed || localQuery);
  if (localQuery !== keepLocal) {
    setLocalQuery(keepLocal);
  }
  return allowed && !keepLocal;
}
