import { create } from "zustand";

export const useOfflinePreferences = create(() => ({
  extended: true,
  videos: false,
}));
export function pageLimit() {
  return useOfflinePreferences.getState().extended ? 8 : 2;
}
export function historyLimit() {
  return useOfflinePreferences.getState().extended ? 144 : 48;
}
