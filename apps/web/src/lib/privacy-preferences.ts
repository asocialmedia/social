export type BrowserPreference =
  | "recommendations"
  | "searchMetrics"
  | "onlineChatSearch";

const settingKey = (key: BrowserPreference) => `asm:privacy:${key}`;

export function collectionEnabled(key: BrowserPreference): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage?.getItem(settingKey(key)) !== "off"
    );
  } catch {
    return false;
  }
}

export function setCollection(key: BrowserPreference, enabled: boolean) {
  window.localStorage.setItem(settingKey(key), enabled ? "on" : "off");
  window.dispatchEvent(new Event("asm:privacy-changed"));
}

export function subscribePrivacy(sync: () => void) {
  window.addEventListener("storage", sync);
  window.addEventListener("asm:privacy-changed", sync);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener("asm:privacy-changed", sync);
  };
}

export const passiveSignals = [
  "IMPRESSION",
  "VIEW_START",
  "VIEW_COMPLETE",
  "DWELL",
  "SKIP",
  "BUFFER",
  "PLAYBACK_STARTUP",
  "PLAYBACK_ERROR",
];

export function allowRecommendationEvent(event: { eventType: string }) {
  return (
    !passiveSignals.includes(event.eventType) ||
    collectionEnabled("recommendations")
  );
}
