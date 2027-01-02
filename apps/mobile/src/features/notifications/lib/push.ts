// Native push registration: obtains a raw FCM registration token and
// registers it with the API, then keeps it fresh and routes taps.
//
// No Expo relay and no EAS project id: this app runs its own worker, which
// talks to Firebase directly (see @asm/notifications/server). That also means
// no third party holds the delivery credentials.
//
// Every step is best-effort and gated so the app works unchanged without push
// configuration:
// - Android needs google-services.json (Firebase) in the build, so
//   getDevicePushTokenAsync fails on a build without it; registration is
//   skipped rather than throwing.
// - Permission is requested once, lazily, after sign-in; a denial just leaves
//   the device unregistered.
// - The endpoint is install-token and session gated server-side, so a fresh
//   install that fails either check simply retries on the next foreground.
//
// Tap routing: a notification carries `data.path` (a web path such as
// /posts/abcd1234). Post paths map onto the native detail screen; everything
// else resolves to the notifications list, which always exists.

import {
  LEGACY_PUSH_CHANNEL_ID,
  PUSH_CHANNELS,
} from "@asm/notifications/shared";
import type { PushChannelImportance } from "@asm/notifications/shared";
import { isRunningInExpoGo } from "expo";
import type * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { logInfo, logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";

import {
  galleryNotice,
  GALLERY_NOTICE_ID,
  presentationForNotice,
} from "./gallery-notice";
import {
  clearMessageNotices,
  registerMessageTask,
  trackNotificationPath,
} from "./message-task";
import { createPushNavigation } from "./push-navigation";
import { pathToNativeRoute } from "./push-path";
import {
  publishPushSetupStatus,
  pushFailureStatus,
  pushSetupPrecheck,
} from "./push-setup";
import { createPushTokenObserver } from "./push-token-observer";
import { isVisibleChatPush } from "./visible-chat";

export { pathToNativeRoute } from "./push-path";

let activePath = "";
export function setPushScreen(path: string) {
  activePath = path;
  trackNotificationPath(path);
}
type NotificationsModule = typeof Notifications;
let notificationsPromise: Promise<NotificationsModule> | null = null;

function loadNotifications(): Promise<NotificationsModule> | null {
  if (Platform.OS === "web" || isRunningInExpoGo()) {
    return null;
  }
  notificationsPromise ??= (async () => {
    const notifications = await import("expo-notifications");
    notifications.setNotificationHandler({
      handleNotification: (notification) =>
        Promise.resolve(
          presentationForNotice(
            notification.request.identifier,
            notification.request.content.data?.localMessage === "1" ||
              isVisibleChatPush(
                notification.request.content.data,
                activePath,
                AppState.currentState === "active"
              )
          )
        ),
    });
    return notifications;
  })();
  return notificationsPromise;
}

export async function notifyGallerySave(video: boolean) {
  if (Platform.OS !== "android") {
    return;
  }
  const notifications = await loadNotifications();
  if (!notifications) {
    return;
  }
  const permission = await notifications.getPermissionsAsync();
  if (!permission.granted) {
    return;
  }
  await notifications.setNotificationChannelAsync("downloads", {
    name: "Downloads",
    importance: notifications.AndroidImportance.LOW,
    enableVibrate: false,
    showBadge: false,
    sound: null,
  });
  await notifications.scheduleNotificationAsync(galleryNotice(video));
}

// Creates the per-category channels the delivery worker posts to (shared ids
// in @asm/notifications), then drops the old catch-all MAX channel. Android
// keeps a channel's importance once created, so retuning "default" in place
// would not have quieted it.
async function ensureAndroidChannels(): Promise<void> {
  const notifications = await loadNotifications();
  if (Platform.OS !== "android" || !notifications) {
    return;
  }
  const importance: Record<PushChannelImportance, number> = {
    default: notifications.AndroidImportance.DEFAULT,
    high: notifications.AndroidImportance.HIGH,
    low: notifications.AndroidImportance.LOW,
  };
  for (const channel of PUSH_CHANNELS) {
    const quiet = channel.importance === "low";
    // oxlint-disable-next-line no-await-in-loop -- five tiny native calls, in order
    await notifications.setNotificationChannelAsync(channel.id, {
      description: channel.description,
      enableLights: !quiet,
      enableVibrate: !quiet,
      importance: importance[channel.importance],
      lightColor: "#ff9500",
      lockscreenVisibility: notifications.AndroidNotificationVisibility.PRIVATE,
      name: channel.name,
      showBadge: true,
      vibrationPattern: quiet ? null : [0, 250, 250, 250],
    });
  }
  try {
    await notifications.deleteNotificationChannelAsync(LEGACY_PUSH_CHANNEL_ID);
  } catch {
    // Already gone on a fresh install.
  }
}

// The push routes authenticate with the session cookie and bearer token like every
// other API route, scoping device tokens to the authenticated user.
async function sessionHeaders(): Promise<Record<string, string>> {
  const cookie = await authClient.getCookie();
  return withAuthHeaders({ "Content-Type": "application/json" }, cookie);
}

export type RunWithInstallToken = <T>(
  action: () => Promise<T>,
  isTokenRejected: (result: T) => boolean
) => Promise<T | null>;

type DeviceTokenRegistration =
  | "registered"
  | "install-token-required"
  | "failed";

async function postToken(
  token: string,
  platform: "android" | "ios"
): Promise<DeviceTokenRegistration> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/api/push/device`, {
      body: JSON.stringify({
        platform,
        provider: "fcm",
        token,
        localMessagePreview: await registerMessageTask(),
      }),
      headers: await sessionHeaders(),
      method: "POST",
    });
    if (response.ok) {
      return "registered";
    }
    if (response.status === 403) {
      const body = (await response.json().catch(() => null)) as {
        error?: unknown;
      } | null;
      if (body?.error === "install-token-required") {
        return "install-token-required";
      }
    }
    logWarn("push.device_register_rejected", {
      status: response.status,
    });
    return "failed";
  } catch (error) {
    logWarn("push.device_register_failed", {
      reason: error instanceof Error ? error.message : String(error),
    });
    return "failed";
  }
}

async function unregisterToken(token: string): Promise<void> {
  try {
    await fetch(`${getApiBaseUrl()}/api/push/device`, {
      body: JSON.stringify({ token }),
      headers: await sessionHeaders(),
      method: "DELETE",
    });
  } catch {
    // Best-effort; a stale token is pruned server-side on delivery failure.
  }
}

let lastRegisteredToken: string | null = null;

// Requests permission and registers this device. Safe to call repeatedly:
// a token already registered this session is not re-sent. Returns the token,
// or null when push is unavailable (no permission, simulator, no Firebase
// config in the build). Reasons are logged distinctly so diagnostics can tell
// "Expo Go" apart from "emulator" apart from "no Firebase in this build".
let registrationGeneration = 0;
let registrationFlight: {
  generation: number;
  promise: Promise<string | null>;
} | null = null;

// `prompt` lets this call show the system permission dialog. Only a direct
// tap on a "Turn on" control passes it; lifecycle registration (sign-in,
// foreground, token rotation) registers silently when permission is already
// granted and otherwise publishes "permission-not-requested".
export function registerForPushNotifications(
  runWithInstallToken: RunWithInstallToken,
  options: { prompt?: boolean } = {}
): Promise<string | null> {
  const generation = registrationGeneration;
  if (registrationFlight?.generation === generation && !options.prompt) {
    return registrationFlight.promise;
  }
  const previous = registrationFlight?.promise;
  const publish = (status: Parameters<typeof publishPushSetupStatus>[0]) => {
    if (registrationGeneration === generation) {
      publishPushSetupStatus(status);
    }
  };
  const promise = (async () => {
    // Serialize account changes so an older registration cannot overwrite the new owner.
    await previous;
    if (generation !== registrationGeneration) {
      return null;
    }
    try {
      const precheck = pushSetupPrecheck({
        isExpoGo: isRunningInExpoGo(),
        platform: Platform.OS,
      });
      if (precheck) {
        publish({ detail: precheck, reason: precheck });
        return null;
      }
      const notifications = await loadNotifications();
      if (!notifications) {
        return null;
      }
      await ensureAndroidChannels();
      let permission = await notifications.getPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        if (!options.prompt) {
          // Background registration never fires the system prompt cold; the
          // notifications screen explains first and asks on the reader's tap.
          publish({
            detail: "Notification permission has not been requested yet.",
            reason: "permission-not-requested",
          });
          return null;
        }
        permission = await notifications.requestPermissionsAsync();
      }
      if (!permission.granted) {
        publish({
          detail: "Notification permission was not granted.",
          reason: "permission-denied",
        });
        return null;
      }
      const deviceToken = await notifications.getDevicePushTokenAsync();
      const token =
        typeof deviceToken.data === "string" ? deviceToken.data : null;
      if (generation !== registrationGeneration) {
        return null;
      }
      if (!token) {
        throw new Error("FCM returned an empty token");
      }
      if (token === lastRegisteredToken) {
        publish({ detail: "Registered", reason: "ready" });
        return token;
      }
      const registration = await runWithInstallToken(
        () =>
          generation === registrationGeneration
            ? postToken(token, "android")
            : Promise.resolve("failed"),
        (result) => result === "install-token-required"
      );
      if (generation !== registrationGeneration) {
        return null;
      }
      if (registration !== "registered") {
        publish({
          detail:
            "Couldn't register notifications with the server. Check your connection and try again.",
          reason: "unknown",
        });
        return null;
      }
      lastRegisteredToken = token;
      publish({ detail: "Registered", reason: "ready" });
      logInfo("push.registered");
      return token;
    } catch (error) {
      publish(pushFailureStatus(error));
      logWarn("push.registration_failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  })();
  registrationFlight = { generation, promise };
  void (async () => {
    await promise;
    if (registrationFlight?.promise === promise) {
      registrationFlight = null;
    }
  })();
  return promise;
}

// Clears the in-memory dedupe so the next register re-sends the token.
export function resetPushRegistration(): void {
  registrationGeneration += 1;
  lastRegisteredToken = null;
  publishPushSetupStatus(null);
}

// The device's FCM token without prompting. It is stable per install, so a
// cold start can still name the token an earlier session registered.
async function currentDeviceToken(): Promise<string | null> {
  const notifications = await loadNotifications();
  if (!notifications || Platform.OS !== "android") {
    return null;
  }
  try {
    const permission = await notifications.getPermissionsAsync();
    if (!permission.granted) {
      return null;
    }
    const deviceToken = await notifications.getDevicePushTokenAsync();
    return typeof deviceToken.data === "string" ? deviceToken.data : null;
  } catch {
    return null;
  }
}

// Unregisters this device's token (best-effort, on sign-out). The in-memory
// token is gone after a cold start, which left the binding on the server and
// sent the previous account's notifications to the next person signing in, so
// the token is read back from the device when memory has none.
export async function unregisterPushNotifications(): Promise<void> {
  registrationGeneration += 1;
  await clearMessageNotices();
  publishPushSetupStatus(null);
  const token = lastRegisteredToken ?? (await currentDeviceToken());
  lastRegisteredToken = null;
  if (token) {
    await unregisterToken(token);
  }
}

// Mirrors the unread count onto the launcher badge.
export async function syncAppBadge(count: number): Promise<void> {
  const notifications = await loadNotifications();
  if (!notifications) {
    return;
  }
  try {
    await notifications.setBadgeCountAsync(Math.max(0, count));
  } catch {
    // Launchers without badge support reject; nothing to show there anyway.
  }
}

// Clears delivered alerts from the tray once everything has been read in app.
export async function dismissDeliveredNotifications(): Promise<void> {
  const notifications = await loadNotifications();
  if (!notifications) {
    return;
  }
  try {
    await notifications.dismissAllNotificationsAsync();
  } catch {
    // Best effort: a stale tray entry is harmless.
  }
}

function runPushListener(action: () => Promise<void>): void {
  void (async () => {
    try {
      await action();
    } catch (error) {
      logWarn("push.listener_failed", { reason: String(error) });
    }
  })();
}

export interface PushReceivedListener {
  remove: () => void;
}

// Subscribes to foreground push notifications to trigger live UI refreshes
// (such as the notification bell badge) the moment an alert arrives.
export function subscribeToPushReceived(
  onReceived: (notification: Notifications.Notification) => void
): PushReceivedListener {
  let active = true;
  let removeSubscription: (() => void) | null = null;
  const notificationPromise = loadNotifications();
  if (!notificationPromise) {
    return {
      remove: () => {
        // Notifications are unavailable in this runtime.
      },
    };
  }
  runPushListener(async () => {
    const notifications = await notificationPromise;
    if (!active || !notifications) {
      return;
    }
    const sub = notifications.addNotificationReceivedListener((notice) => {
      if (notice.request.identifier !== GALLERY_NOTICE_ID) {
        onReceived(notice);
      }
    });
    removeSubscription = () => sub.remove();
  });
  return {
    remove: () => {
      active = false;
      removeSubscription?.();
    },
  };
}

export interface PushTapListener {
  remove: () => void;
}

// Routes a notification tap. Subscribes to future taps and also drains the
// tap that launched the app (cold start), which the runtime stores until read.
//
// `navigate` is injected so the caller (which holds the router) decides how a
// route is pushed; this module stays free of navigation imports.
export function subscribeToPushTaps(
  navigate: (route: string) => void,
  isReady: () => boolean
): PushTapListener {
  let active = true;
  let removeSubscription: (() => void) | null = null;
  const notificationPromise = loadNotifications();
  if (!notificationPromise) {
    return {
      remove: () => {
        // Notifications are unavailable in this runtime.
      },
    };
  }

  const navigation = createPushNavigation(navigate, isReady);
  const handled = new Set<string>();
  const handle = (response: Notifications.NotificationResponse | null) => {
    const path = response?.notification.request.content.data?.path;
    const route =
      typeof path === "string" ? pathToNativeRoute(path) : "/notifications";
    if (!response) {
      return;
    }
    const key = `${response.notification.request.identifier}:${response.actionIdentifier}`;
    if (!active || handled.has(key)) {
      return;
    }
    handled.add(key);
    runPushListener(async () => {
      const notifications = await notificationPromise;
      await notifications.clearLastNotificationResponseAsync();
    });
    if (response.notification.request.identifier !== GALLERY_NOTICE_ID) {
      navigation.open(route);
    }
  };

  runPushListener(async () => {
    const notifications = await notificationPromise;
    if (!active) {
      return;
    }
    const subscription =
      notifications.addNotificationResponseReceivedListener(handle);
    removeSubscription = () => subscription.remove();
    let lastResponse: Notifications.NotificationResponse | null = null;
    try {
      lastResponse = await notifications.getLastNotificationResponseAsync();
    } catch {
      lastResponse = null;
    }
    // A live tap can arrive while the cold-start response is being read.
    if (handled.size === 0) {
      handle(lastResponse);
    }
  });

  return {
    remove: () => {
      active = false;
      navigation.cancel();
      removeSubscription?.();
    },
  };
}

export function subscribeToPushTokenChanges(
  listener: () => void
): PushTapListener {
  let active = true;
  let removeSubscription: (() => void) | null = null;
  const notificationPromise = loadNotifications();
  if (!notificationPromise) {
    return {
      remove: () => {
        // Notifications are unavailable in this runtime.
      },
    };
  }
  runPushListener(async () => {
    const notifications = await notificationPromise;
    if (!active) {
      return;
    }
    const onToken = createPushTokenObserver(
      () => lastRegisteredToken,
      listener
    );
    const subscription = notifications.addPushTokenListener((token) =>
      onToken(token.data)
    );
    removeSubscription = () => subscription.remove();
  });
  return {
    remove: () => {
      active = false;
      removeSubscription?.();
    },
  };
}
