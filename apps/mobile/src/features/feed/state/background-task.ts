import * as BackgroundTask from "expo-background-task";
import * as SecureStore from "expo-secure-store";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";
import { z } from "zod";

import { authClient } from "@/features/auth/lib/auth-client";
import { readSnapshot, writeSnapshot } from "@/lib/cache/persistent-file";
import { loadInstallToken } from "@/lib/installation/install-credentials";
import { installFetchInterceptor } from "@/lib/installation/install-fetch";
import { getApiBaseUrl } from "@/lib/network/api-env";

import { cacheablePost } from "../lib/cacheable-post";
import { fetchFeedPage } from "../lib/feed-api";
import { HEAD_CACHE, installBackgroundScheduler } from "./background-head";
import type { BackgroundTarget, ScheduledHead } from "./background-head";

const task = "asm.home.refresh.v1";
const targetSchema = z.object({
  userId: z.string().min(1),
  cacheKey: z.string().min(1),
  variant: z.enum(["latest", "personalized", "trending", "following"]),
  network: z.object({
    profile: z.string(),
    scope: z.string(),
    locale: z.string(),
    source: z.enum(["asm", "all"]).optional(),
  }),
});
async function readTarget() {
  const raw = await SecureStore.getItemAsync(task);
  return raw ? targetSchema.parse(JSON.parse(raw)) : null;
}

async function refresh() {
  const target = await readTarget();
  if (!target || AppState.currentState === "active") {
    return;
  }
  const apiBase = getApiBaseUrl();
  installFetchInterceptor(apiBase);
  // GETs work for existing sessions without a mutation token, just as in Home.
  await loadInstallToken();
  const cookie = await authClient.getCookie();
  if (!cookie) {
    return;
  }
  const session = await authClient.getSession();
  if (
    session.data?.user.id !== target.userId ||
    cookie !== (await authClient.getCookie())
  ) {
    return;
  }
  try {
    const { syncPending } = await import("@/lib/offline/replay");
    await syncPending(target.userId, () => AppState.currentState !== "active");
  } catch {
    // An unavailable outbox must not suppress head refresh.
  }
  const fetchedAt = Date.now();
  const page = await fetchFeedPage(target.variant, null, {
    apiBase,
    cookie,
    network: target.network,
    refreshHead: true,
    timeoutMs: 6000,
  });
  page.posts = page.posts.filter(cacheablePost);
  const current = await readTarget();
  if (
    !page.posts.length ||
    current?.cacheKey !== target.cacheKey ||
    current.userId !== target.userId ||
    cookie !== (await authClient.getCookie())
  ) {
    return;
  }
  await writeSnapshot(HEAD_CACHE, {
    entries: { head: { data: { cacheKey: target.cacheKey, page }, fetchedAt } },
    version: 1,
  });
  // Normal UI cache writes are best effort. A scheduled refresh only succeeds
  // if its own head or a newer head for this viewer can actually be restored.
  const snapshot = await readSnapshot<ScheduledHead>(HEAD_CACHE);
  const { head } = snapshot.entries;
  if (
    !head ||
    head.fetchedAt < fetchedAt ||
    head.data.cacheKey !== target.cacheKey ||
    !head.data.page.posts.length
  ) {
    throw new Error("Scheduled feed head was not persisted");
  }
}

async function configure(target: BackgroundTarget | null) {
  if (target) {
    await SecureStore.setItemAsync(task, JSON.stringify(target));
    if (!(await TaskManager.isTaskRegisteredAsync(task))) {
      await BackgroundTask.registerTaskAsync(task, { minimumInterval: 30 });
    }
  } else {
    await SecureStore.deleteItemAsync(task);
    await writeSnapshot(HEAD_CACHE, { entries: {}, version: 1 });
    if (await TaskManager.isTaskRegisteredAsync(task)) {
      await BackgroundTask.unregisterTaskAsync(task);
    }
  }
}

if (Platform.OS === "android" || Platform.OS === "ios") {
  TaskManager.defineTask(task, async () => {
    try {
      await refresh();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
  let pending = Promise.resolve();
  installBackgroundScheduler((target) => {
    pending = pending
      .then(() => configure(target))
      .catch(() => {
        // Restricted devices continue to use foreground refresh.
      });
  });
}
