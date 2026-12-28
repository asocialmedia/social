import { parseOutletPrefs } from "@asm/ui/lib/world-stories";
import type { Outlet, OutletPrefs } from "@asm/ui/lib/world-stories";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";

const key = "asm-world-prefs-v1";
const listeners = new Set<() => void>();
let snapshot: OutletPrefs & { ready: boolean } = {
  muted: [],
  pinned: [],
  ready: false,
};
let loading = false;
function publish(prefs: OutletPrefs) {
  snapshot = { ...prefs, ready: true };
  for (const listener of listeners) {
    listener();
  }
}
async function restore() {
  const raw = await SecureStore.getItemAsync(key).catch(() => null);
  if (!snapshot.ready) {
    publish(parseOutletPrefs(raw));
  }
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!loading && !snapshot.ready) {
    loading = true;
    void restore();
  }
  return () => {
    listeners.delete(listener);
  };
}
const current = () => snapshot;
export function useOutletPrefs() {
  return useSyncExternalStore(subscribe, current, current);
}
export function persistPrefs(pinned: Outlet[], muted: Outlet[]) {
  const prefs = { muted, pinned };
  publish(prefs);
  void SecureStore.setItemAsync(key, JSON.stringify(prefs)).catch(() => null);
}
