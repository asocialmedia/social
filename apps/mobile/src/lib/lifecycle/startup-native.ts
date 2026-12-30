import * as SecureStore from "expo-secure-store";
import { Platform, TurboModuleRegistry } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { preloadHomePreview } from "@/features/feed/lib/home-preview";
import { hydrateMediaDimensions } from "@/features/feed/lib/media-dimensions";
import { preloadScheduledHead } from "@/features/feed/state/background-head";
import { hydrateFeedSource } from "@/features/feed/state/feed-source-store";
import { hydrateFeedCache } from "@/features/feed/state/feed-store";
import { hydrateHomeTabMemory } from "@/features/feed/state/tab-store-native";
import { hydrateGustMute } from "@/features/gusts/state/gust-mute-store";
import { hydratePopupCache } from "@/features/home/components/profile-cache";
import { hydratePostDetailCache } from "@/features/post/lib/post-cache";
import { hydrateThemePreference } from "@/theme/theme-preference-native";

import { loadLaunchResumeRoute } from "./app-resume";
import { prepareStartup } from "./startup";

// Hydrate the existing Better Auth cache before mounting account-scoped
// screens. Its request hook otherwise restores this only after mount.
async function hydrateSession(): Promise<void> {
  if (Platform.OS === "web") {
    return;
  }
  const atom = authClient.$store.atoms.session;
  const initial = atom.get();
  if (initial.data) {
    return;
  }
  const raw = await SecureStore.getItemAsync("asocialmedia_session_data");
  if (!raw) {
    return;
  }
  const cached = JSON.parse(raw) as NonNullable<typeof initial.data> | null;
  if (
    cached?.user?.id &&
    cached.session?.id &&
    new Date(cached.session.expiresAt).getTime() > Date.now() &&
    atom.get() === initial
  ) {
    atom.set({ ...initial, data: cached, error: null, isPending: false });
  }
}

function currentViewer() {
  return authClient.$store.atoms.session.get().data?.user?.id;
}

let preparation: Promise<string | null> | undefined;
export function prepareNativeStartup(): Promise<string | null> {
  preparation ??= (async () => {
    // With inline requires, Gesture Handler 3.3 can render its Android root
    // before the native module installs the registry ID that the view reads.
    if (Platform.OS === "android") {
      TurboModuleRegistry.getEnforcing("RNGestureHandlerModule");
    }
    // Speculative reads run beside the existing launch work. Neither disk
    // misses nor the first network response extend the splash screen.
    void Promise.allSettled([preloadHomePreview(), hydrateFeedSource()]);
    let resumePath: string | null = null;
    await prepareStartup([
      hydrateThemePreference,
      async () => {
        await hydrateSession();
        const viewer = currentViewer();
        if (viewer) {
          void Promise.allSettled([
            preloadScheduledHead(viewer, currentViewer),
            import("@/features/network/state/use-network-settings").then(
              ({ preloadHomePolicy }) =>
                preloadHomePolicy(viewer, currentViewer)
            ),
          ]);
        }
      },
      hydrateFeedCache,
      hydrateMediaDimensions,
      hydrateHomeTabMemory,
      hydratePopupCache,
      hydratePostDetailCache,
      hydrateGustMute,
      async () => {
        const resume = await loadLaunchResumeRoute();
        resumePath = resume?.pathname ?? "/";
      },
    ]);
    return resumePath;
  })();
  return preparation;
}
