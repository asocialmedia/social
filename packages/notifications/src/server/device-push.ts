// Native push transport, direct to Firebase Cloud Messaging (FCM).
//
// There is no third-party relay: this app runs its own worker, which holds a
// Google service account and authenticates straight to fcm.googleapis.com. No
// Expo account or EAS project is involved.
//
// Android push IS Firebase - there is no alternative transport - so the one
// non-negotiable piece of setup is Firebase: `google-services.json` in the app
// build (so the device can mint a registration token) and a service-account
// key on the server (so the worker can send). See ./fcm.ts for the sender.

import type { FcmAccessTokenCache } from "./fcm";
import { resolveFcmServiceAccount, sendFcmPush } from "./fcm";
import type { PushLogger } from "./log";
import type { PushDelivery } from "./payload";

export {
  buildFcmMessage,
  getFcmAccessToken,
  isFcmToken,
  parseServiceAccount,
  resolveFcmServiceAccount,
  sendFcmPush,
} from "./fcm";
export type {
  FcmAccessTokenCache,
  FcmPushResult,
  FcmServiceAccount,
  FcmTarget,
} from "./fcm";

export interface DeviceTarget {
  platform: string;
  provider: string;
  token: string;
}

export interface DevicePushResult {
  retryable?: boolean;
  failed: number;
  sent: number;
  // Tokens FCM reported as gone; the caller prunes these.
  unregistered: string[];
}

export interface SendDevicePushOptions {
  // Process-wide access-token cache, owned by the caller so it survives
  // between notifications.
  cache?: FcmAccessTokenCache | null;
  fetchImpl?: typeof fetch;
  logger?: PushLogger;
  now?: () => number;
}

// Delivers one notification to a user's native devices. Never throws: a
// transport failure is counted so the worker job cannot be poisoned by a push
// outage.
export async function sendDevicePush(
  notification: PushDelivery,
  targets: DeviceTarget[],
  options: SendDevicePushOptions = {}
): Promise<DevicePushResult> {
  if (targets.length === 0) {
    return { failed: 0, sent: 0, unregistered: [] };
  }
  const serviceAccount = resolveFcmServiceAccount();
  if (
    cachedAccount?.clientEmail !== serviceAccount?.clientEmail ||
    cachedAccount?.projectId !== serviceAccount?.projectId ||
    cachedAccount?.privateKey !== serviceAccount?.privateKey
  ) {
    cachedAccessToken = null;
    cachedAccount = serviceAccount;
  }
  const generation = cachedAccount;
  return await sendFcmPush(notification, targets, {
    cache: options.cache === undefined ? cachedAccessToken : options.cache,
    fetchImpl: options.fetchImpl,
    logger: options.logger,
    now: options.now,
    onAccessToken: (cache) => {
      // A delayed response from the previous account must not repopulate the cache.
      if (generation === cachedAccount) {
        cachedAccessToken = cache;
      }
    },
    serviceAccount,
  });
}

let cachedAccount: ReturnType<typeof resolveFcmServiceAccount> = null;
let cachedAccessToken: FcmAccessTokenCache | null = null;

// True when native push is configured. The worker checks this to skip the
// database reads entirely on deployments without a service account.
export function isDevicePushConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return resolveFcmServiceAccount(env) !== null;
}
