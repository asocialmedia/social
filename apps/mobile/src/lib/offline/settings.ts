import * as secure from "expo-secure-store";

import { useOfflinePreferences } from "./preferences";

const key = "asm.offline.settings.v1";
export function loadPreferences() {
  try {
    const saved = JSON.parse(secure.getItem(key) ?? "{}");
    useOfflinePreferences.setState({
      extended: saved.extended !== false,
      videos: saved.videos === true,
    });
  } catch {
    // Keep device defaults when preferences are unavailable.
  }
}
export function updatePreference(change: {
  extended?: boolean;
  videos?: boolean;
}) {
  secure.setItem(
    key,
    JSON.stringify({ ...useOfflinePreferences.getState(), ...change })
  );
  useOfflinePreferences.setState(change);
}
