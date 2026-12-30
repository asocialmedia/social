import { Platform, TurboModuleRegistry } from "react-native";

import { authClient, readStoredSession } from "@/features/auth/lib/auth-client";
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
import type { ResumeState } from "./app-resume";
import { launchCaches, prepareStartup } from "./startup";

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
  const raw = await readStoredSession();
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

async function hydrateViewerFeed(session: Promise<void>) {
  await session;
  const viewer = currentViewer();
  if (!viewer) {
    return;
  }
  await Promise.allSettled([
    preloadScheduledHead(viewer, currentViewer),
    import("@/features/network/state/use-network-settings").then(
      ({ preloadHomePolicy }) => preloadHomePolicy(viewer, currentViewer)
    ),
  ]);
}

async function hydrateHome(session: Promise<void>) {
  await Promise.allSettled([
    hydrateFeedCache(),
    preloadHomePreview(),
    hydrateFeedSource(),
    hydrateViewerFeed(session),
  ]);
}

const cacheReaders = {
  feed: hydrateFeedCache,
  post: hydratePostDetailCache,
  profile: hydratePopupCache,
  explore: async () => {
    const { hydrateExploreCache } =
      await import("@/features/explore/lib/explore-cache-native");
    await hydrateExploreCache();
  },
  hn: async () => {
    const { hydrateHnCache } =
      await import("@/features/hackernews/lib/hn-cache-native");
    await hydrateHnCache();
  },
};

let homeHydration: Promise<void> | undefined;
function warmHome(session: Promise<void> = Promise.resolve()) {
  homeHydration ??= hydrateHome(session);
  return homeHydration;
}

export function warmRemainingCaches() {
  void Promise.allSettled([
    warmHome(),
    hydratePopupCache(),
    hydratePostDetailCache(),
  ]);
}

export async function prepareNativeStartup(): Promise<ResumeState | null> {
  // Gesture Handler must register the Android root before its first render.
  if (Platform.OS === "android") {
    TurboModuleRegistry.getEnforcing("RNGestureHandlerModule");
  }
  let resume: ResumeState | null = null;
  const session = hydrateSession().catch(() => {
    // Locked or corrupt storage leaves the viewer signed out until revalidation.
  });
  await prepareStartup([
    hydrateThemePreference,
    () => session,
    hydrateMediaDimensions,
    hydrateHomeTabMemory,
    hydrateGustMute,
    async () => {
      resume = await loadLaunchResumeRoute();
      const caches = launchCaches(resume?.pathname ?? "/");
      await Promise.allSettled(
        Array.from(caches, (cache) =>
          cache === "home" ? warmHome(session) : cacheReaders[cache]()
        )
      );
    },
  ]);
  return resume;
}
