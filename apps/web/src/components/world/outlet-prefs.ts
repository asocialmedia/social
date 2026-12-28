"use client";

import { parseOutletPrefs } from "@asm/ui/lib/world-stories";
import type { OutletPrefs } from "@asm/ui/lib/world-stories";
import { useSyncExternalStore } from "react";

const PREFS_KEY = "asm:world:prefs:v1";

const EMPTY_PREFS: OutletPrefs = { muted: [], pinned: [] };
let cachedPrefsRaw: string | null | undefined;
let cachedPrefsSnapshot: OutletPrefs = EMPTY_PREFS;
const prefsListeners = new Set<() => void>();

function subscribePrefs(listener: () => void) {
  prefsListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    prefsListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function getPrefsSnapshot(): OutletPrefs {
  if (typeof window === "undefined") {
    return EMPTY_PREFS;
  }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw !== cachedPrefsRaw) {
      cachedPrefsRaw = raw;
      cachedPrefsSnapshot = parseOutletPrefs(raw);
    }
    return cachedPrefsSnapshot;
  } catch {
    return cachedPrefsSnapshot;
  }
}

function getServerPrefsSnapshot(): OutletPrefs {
  return EMPTY_PREFS;
}

export function writeOutletPrefs(next: OutletPrefs) {
  const raw = JSON.stringify(next);
  cachedPrefsSnapshot = next;
  try {
    window.localStorage.setItem(PREFS_KEY, raw);
    cachedPrefsRaw = raw;
  } catch {
    // Keep the in-memory snapshot when storage writes fail.
    try {
      cachedPrefsRaw = window.localStorage.getItem(PREFS_KEY);
    } catch {
      cachedPrefsRaw = raw;
    }
  }
  for (const listener of prefsListeners) {
    listener();
  }
}

export function useOutletPrefs() {
  return useSyncExternalStore(
    subscribePrefs,
    getPrefsSnapshot,
    getServerPrefsSnapshot
  );
}
