"use client";
import { useSyncExternalStore } from "react";

export function subscribeConnectivity(change: () => void) {
  window.addEventListener("online", change);
  window.addEventListener("offline", change);
  return () => {
    window.removeEventListener("online", change);
    window.removeEventListener("offline", change);
  };
}
export function useOffline() {
  return useSyncExternalStore(
    subscribeConnectivity,
    () => window.navigator.onLine === false,
    () => false
  );
}
