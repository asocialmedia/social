import { networkPreferenceScope } from "@asm/protocols/discovery";
import type { NetworkSettings } from "@asm/protocols/discovery";
import { z } from "zod";

import { NetworkRequestError, networkSettingsSchema } from "./network-api";

const key = "asm.feed.policy.v1";
const maxAge = 24 * 60 * 60 * 1000;
const policy = z.object({
  viewer: z.string().min(1),
  fetchedAt: z.number().int(),
  settings: networkSettingsSchema.pick({
    preferences: true,
    revision: true,
    topicScope: true,
  }),
});

export function restoreOfflinePolicy(
  raw: string | null,
  viewer: string,
  now: number
) {
  if (!raw || viewer === "guest") {
    return;
  }
  try {
    const saved = policy.parse(JSON.parse(raw));
    const age = now - saved.fetchedAt;
    if (saved.viewer === viewer && age >= 0 && age < maxAge) {
      // The key identifies the saved feed. Restrict display permissions
      // independently so a stricter launch policy can still find safe rows.
      const cacheScope = networkPreferenceScope(saved.settings);
      saved.settings.preferences.showExplicitContent = false;
      delete saved.settings.preferences.adultEligible;
      return { cacheScope, settings: saved.settings };
    }
  } catch {
    // Malformed policies cannot enable cached feed rows.
  }
}

// Expo wraps fetch failures in FetchError, whereas React Native can throw
// TypeError. Connectivity and the request stage determine eligibility.
export async function offlineRequestPolicy(
  viewer: string,
  error: unknown,
  getState: () => Promise<{
    isConnected?: boolean;
    isInternetReachable?: boolean;
  }>
) {
  if (error instanceof NetworkRequestError) {
    return;
  }
  const state = await getState().catch(() => null);
  if (state?.isConnected === false || state?.isInternetReachable === false) {
    return readOfflinePolicy(viewer);
  }
}

export async function readOfflinePolicy(viewer: string) {
  const preview = await readHomePreviewPolicy(viewer);
  return preview?.settings;
}

export async function readHomePreviewPolicy(viewer: string) {
  try {
    const store = await import("expo-secure-store");
    return restoreOfflinePolicy(
      await store.getItemAsync(key),
      viewer,
      Date.now()
    );
  } catch {
    // Locked storage must leave the feed unavailable.
  }
}

// Serialize replacement and logout so an older write cannot outlive a clear.
let pending = Promise.resolve();
export function saveOfflinePolicy(
  viewer?: string,
  settings?: NetworkSettings,
  fetchedAt?: number
) {
  pending = pending
    .then(async () => {
      const store = await import("expo-secure-store");
      if (!viewer || !settings) {
        return store.deleteItemAsync(key);
      }
      const data = policy.parse({ viewer, fetchedAt, settings });
      try {
        return await store.setItemAsync(key, JSON.stringify(data));
      } catch {
        return store.deleteItemAsync(key);
      }
    })
    .catch(() => {
      // If encrypted storage is unavailable, offline startup must fail closed.
    });
  return pending;
}
