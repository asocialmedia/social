// Native push transport, direct to Firebase Cloud Messaging (HTTP v1).
//
// There is no third-party relay here: the worker holds a Google service
// account and authenticates straight to fcm.googleapis.com, so no Expo account
// or EAS project is involved. The app mints a raw FCM registration token with
// expo-notifications' getDevicePushTokenAsync and registers it with
// provider "fcm".
//
// Auth is a two-step OAuth2 flow: sign a short-lived JWT with the service
// account's private key, exchange it for an access token, then send. The
// access token is cached in-process until just before it expires, so a burst
// of notifications pays for one token.
//
// Android collapses same-collapseKey messages in the tray, mirroring web
// push's tag behavior; the `data.path` is what the app's tap handler reads.

import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { SignJWT, importPKCS8 } from "jose";

import { pushChannel } from "../shared/channels";
import type { PushChannelImportance } from "../shared/channels";
import { describePushError } from "./log";
import type { PushLogger } from "./log";
import { buildPushPayload, pushChannelForDelivery } from "./payload";
import type { PushDelivery } from "./payload";

export const FCM_OAUTH_ENDPOINT = "https://oauth2.googleapis.com/token";
export const FCM_MESSAGING_SCOPE =
  "https://www.googleapis.com/auth/firebase.messaging";
const FCM_SEND_BASE = "https://fcm.googleapis.com/v1/projects";

// Refresh a little before real expiry so a token never expires mid-send.
const TOKEN_EXPIRY_SKEW_SECONDS = 60;
// The service-account JWT lifetime; Google rejects anything over an hour.
const ASSERTION_LIFETIME_SECONDS = 3600;

export interface FcmServiceAccount {
  clientEmail: string;
  // The PEM private key, exactly as Firebase hands it over (escaped newlines
  // are normalized by parseServiceAccount).
  privateKey: string;
  projectId: string;
}

export interface FcmTarget {
  platform: string;
  provider: string;
  token: string;
}

export interface FcmPushResult {
  retryable?: boolean;
  failed: number;
  sent: number;
  // Tokens FCM reported as UNREGISTERED; the caller prunes these.
  unregistered: string[];
}

interface FcmErrorResponse {
  error?: {
    details?: { errorCode?: string }[];
    status?: string;
  };
}

// A FCM registration token is an opaque, long string. Any stored token that is
// clearly an Expo token belongs to the other transport, so it is skipped here
// rather than rejected by Google.
export function isFcmToken(token: string): boolean {
  return token.length > 0 && !token.startsWith("ExponentPushToken");
}

// Parses a service-account JSON blob (the file Firebase lets you download).
// Returns null when the shape is wrong, so a misconfigured deployment degrades
// to "push off" instead of throwing on the first notification.
export function parseServiceAccount(
  raw: string | null | undefined
): FcmServiceAccount | null {
  if (!raw?.trim()) {
    return null;
  }
  try {
    let normalized = raw.trim();
    if (normalized.startsWith("'") && normalized.endsWith("'")) {
      normalized = normalized.slice(1, -1);
    }
    // Container env parsers can expand PEM escapes inside an otherwise valid JSON object.
    let inString = false;
    let escaped = false;
    let json = "";
    for (const character of normalized) {
      if (inString && !escaped && (character.codePointAt(0) ?? Infinity) < 32) {
        json += JSON.stringify(character).slice(1, -1);
        continue;
      }
      json += character;
      if (escaped) {
        escaped = false;
      } else if (character === "\\" && inString) {
        escaped = true;
      } else if (character === '"') {
        inString = !inString;
      }
    }
    const decoded: unknown = JSON.parse(json);
    const parsed = (
      typeof decoded === "string" ? JSON.parse(decoded) : decoded
    ) as {
      client_email?: unknown;
      private_key?: unknown;
      project_id?: unknown;
    };
    const clientEmail = parsed.client_email;
    const privateKey = parsed.private_key;
    const projectId = parsed.project_id;
    if (
      typeof clientEmail !== "string" ||
      typeof privateKey !== "string" ||
      typeof projectId !== "string" ||
      !clientEmail ||
      !privateKey ||
      !projectId
    ) {
      return null;
    }
    // Firebase's downloaded JSON escapes newlines; a value pasted through a
    // shell/dotenv may arrive already unescaped. Normalize both to real PEM.
    return {
      clientEmail,
      privateKey: privateKey.includes("\\n")
        ? privateKey.replaceAll("\\n", "\n")
        : privateKey,
      projectId,
    };
  } catch {
    return null;
  }
}

export interface FcmAccessTokenCache {
  expiresAt: number;
  token: string;
}

const FCM_REQUEST_TIMEOUT_MS = 5000;
const FCM_SEND_MAX_ATTEMPTS = 2;
const FCM_SEND_RETRY_BASE_MS = 250;
const MAX_DEVICE_TARGETS_PER_USER = 20;
const PUSH_BATCH_BUDGET_MS = 30_000;

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function readAccountFile(file: string): FcmServiceAccount | null {
  try {
    // oxlint-disable-next-line no-bitwise -- Combine file flags to avoid blocking on misconfigured pipes.
    const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size < 1 || stat.size > 65_536) {
        return null;
      }
      const buffer = Buffer.alloc(stat.size + 1);
      const count = readSync(fd, buffer, 0, buffer.length, 0);
      if (count !== stat.size) {
        return null;
      }
      return parseServiceAccount(buffer.toString("utf-8", 0, count));
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function resolveFcmServiceAccount(
  env: NodeJS.ProcessEnv = process.env
): FcmServiceAccount | null {
  const file = env.FCM_SERVICE_ACCOUNT_FILE;
  if (file !== undefined) {
    if (env.FCM_SERVICE_ACCOUNT_JSON !== undefined || !path.isAbsolute(file)) {
      return null;
    }
    return readAccountFile(file);
  }
  if (env.FCM_SERVICE_ACCOUNT_JSON !== undefined) {
    return parseServiceAccount(env.FCM_SERVICE_ACCOUNT_JSON);
  }
  if (env !== process.env) {
    return null;
  }
  // Preserve the three legacy locations for existing installations without explicit configuration.
  for (const directory of [".", "../..", ".."]) {
    const account = readAccountFile(
      path.resolve(process.cwd(), directory, "asocialmedia-adminsdk.json")
    );
    if (account) {
      return account;
    }
  }
  return null;
}

// Mints an OAuth2 access token for the messaging scope. `now` and `fetchImpl`
// are injectable for tests; the cache is passed in so the caller owns its
// lifetime.
export async function getFcmAccessToken(
  account: FcmServiceAccount,
  options: {
    cache?: FcmAccessTokenCache | null;
    fetchImpl?: typeof fetch;
    now?: () => number;
  } = {}
): Promise<FcmAccessTokenCache | null> {
  const now = options.now ?? Date.now;
  const nowSeconds = Math.floor(now() / 1000);

  if (
    options.cache &&
    options.cache.expiresAt - TOKEN_EXPIRY_SKEW_SECONDS > nowSeconds
  ) {
    return options.cache;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const key = await importPKCS8(account.privateKey, "RS256");
    const assertion = await new SignJWT({
      scope: FCM_MESSAGING_SCOPE,
    })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setAudience(FCM_OAUTH_ENDPOINT)
      .setIssuedAt(nowSeconds)
      .setIssuer(account.clientEmail)
      .setExpirationTime(nowSeconds + ASSERTION_LIFETIME_SECONDS)
      .sign(key);

    const response = await fetchWithTimeout(
      fetchImpl,
      FCM_OAUTH_ENDPOINT,
      {
        body: new URLSearchParams({
          assertion,
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        }).toString(),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      },
      FCM_REQUEST_TIMEOUT_MS
    );
    if (!response.ok) {
      return null;
    }
    const payload = (await response.json()) as {
      access_token?: unknown;
      expires_in?: unknown;
    };
    if (typeof payload.access_token !== "string") {
      return null;
    }
    const expiresIn =
      typeof payload.expires_in === "number" ? payload.expires_in : 3600;
    const cache: FcmAccessTokenCache = {
      expiresAt: nowSeconds + expiresIn,
      token: payload.access_token,
    };
    return cache;
  } catch {
    return null;
  }
}

function statusIcon(type: string) {
  switch (type) {
    case "AMPLIFY": {
      return { icon: "upvote", color: "#ff8200" };
    }
    case "FOLLOW":
    case "COMMUNITY_JOIN_REQUEST": {
      return { icon: "follow", color: "#ff8200" };
    }
    case "MENTION": {
      return { icon: "mention", color: "#8052ef" };
    }
    case "DEN_MESSAGE":
    case "COMMUNITY_CHAT":
    case "REPLY":
    case "COMMENT": {
      return { icon: "message", color: "#008ed6" };
    }
    case "MODERATION":
    case "DEN_MEMBERSHIP_ENDED": {
      return { icon: "alert", color: "#e64b55" };
    }
    default: {
      return { icon: "bell", color: "#ff9500" };
    }
  }
}

interface FcmMessage {
  android: {
    collapseKey: string;
    notification: {
      channelId: string;
      visibility: "PRIVATE";
      color: string;
      icon: string;
      defaultSound?: boolean;
      defaultVibrateTimings?: boolean;
      notificationPriority?: string;
      tag: string;
    };
    priority: "HIGH";
  };
  data: Record<string, string>;
  notification: { body: string; title: string; image?: string };
  token: string;
}

const FCM_PRIORITY: Record<PushChannelImportance, string> = {
  default: "PRIORITY_DEFAULT",
  high: "PRIORITY_HIGH",
  low: "PRIORITY_LOW",
};

// FCM's `data` payload is string-to-string only.
export function buildFcmMessage(
  notification: PushDelivery,
  token: string
): FcmMessage {
  const payload = buildPushPayload(notification);
  const channel = pushChannel(pushChannelForDelivery(notification));
  const style =
    "payload" in notification
      ? { icon: "message", color: "#0891b2" }
      : statusIcon(notification.type);
  return {
    android: {
      collapseKey: payload.tag,
      notification: {
        // The channel decides sound and heads-up on Android 8+; the priority
        // only matters on older releases, so it follows the channel too.
        channelId: channel.id,
        color: style.color,
        icon: `asm_notice_${style.icon}`,
        visibility: "PRIVATE",
        defaultSound: channel.importance !== "low",
        defaultVibrateTimings: channel.importance !== "low",
        notificationPriority: FCM_PRIORITY[channel.importance],
        tag: payload.tag,
      },
      priority: "HIGH",
    },
    data: {
      body: payload.body,
      notificationId: notification.id,
      channelId: channel.id,
      ...(payload.focus ? { focus: payload.focus } : {}),
      path: payload.path,
      title: payload.title,
    },
    notification: {
      body: payload.body,
      title: payload.title,
      ...(payload.image ? { image: payload.image } : {}),
    },
    token,
  };
}

// Older clients need an OS-rendered alert. Only an enrolled Android task
// can turn an opaque message id into a local preview while backgrounded.
export function messageForDevice(
  notification: PushDelivery,
  target: FcmTarget
) {
  if (
    target.platform === "android-local-preview" &&
    "payload" in notification &&
    notification.payload.path === "/messages" &&
    notification.payload.tag === "messages"
  ) {
    const { focus } = notification.payload;
    return {
      android: { priority: "HIGH", ttl: "86400s" },
      data: {
        localMessage: "1",
        notificationId: notification.id,
        channelId: pushChannel(pushChannelForDelivery(notification)).id,
        path: "/messages",
        ...(focus ? { focus } : {}),
      },
      token: target.token,
    };
  }
  return buildFcmMessage(notification, target.token);
}

// FCM returns 404 (or UNREGISTERED) for a token it no longer knows: the app was
// uninstalled or the token rotated. Only that is a safe prune signal.
//
// INVALID_ARGUMENT (400) is deliberately NOT treated as unregistered even though
// a malformed token can produce it: the same status also covers payload-level
// errors. A bug in buildFcmMessage would then make every send return 400 and
// prune every user's token in one pass - a silent, fleet-wide outage that each
// user could only fix by reinstalling. A dead token merely wastes one request
// until FCM reports it properly, so the conservative reading is the correct one.
function isUnregistered(status: number, body: FcmErrorResponse): boolean {
  if (status === 404) {
    return true;
  }
  const codes = body.error?.details?.map((entry) => entry.errorCode) ?? [];
  return codes.includes("UNREGISTERED") || body.error?.status === "NOT_FOUND";
}

export interface SendFcmOptions {
  cache?: FcmAccessTokenCache | null;
  fetchImpl?: typeof fetch;
  logger?: PushLogger;
  now?: () => number;
  onAccessToken?: (cache: FcmAccessTokenCache) => void;
  serviceAccount: FcmServiceAccount | null;
}

// `detail` carries the status/reason so the caller can log WHY a send failed;
// the counts alone cannot distinguish an expired credential from a rate limit.
type FcmSendOutcome =
  | { kind: "failed"; detail: { reason: string; status: number | null } }
  | { kind: "sent" }
  | { kind: "unregistered" };

// One message, one HTTP call. Extracted so the send loop below has a single
// awaited call per iteration and the try/catch stays off the loop body.
async function sendFcmMessage(
  endpoint: string,
  accessToken: string,
  notification: PushDelivery,
  target: FcmTarget,
  fetchImpl: typeof fetch
): Promise<FcmSendOutcome> {
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      endpoint,
      {
        body: JSON.stringify({
          message: messageForDevice(notification, target),
        }),
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
        },
        method: "POST",
      },
      FCM_REQUEST_TIMEOUT_MS
    );
    if (response.ok) {
      return { kind: "sent" };
    }
    const body = (await response.json().catch(() => ({}))) as FcmErrorResponse;
    if (isUnregistered(response.status, body)) {
      return { kind: "unregistered" };
    }
    const codes = body.error?.details?.map((entry) => entry.errorCode) ?? [];
    return {
      detail: {
        reason: body.error?.status ?? codes.join(",") ?? "unknown",
        status: response.status,
      },
      kind: "failed",
    };
  } catch (error) {
    return { detail: describePushError(error), kind: "failed" };
  }
}

function isRetryableFcmStatus(status: number | null): boolean {
  return (
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status === null ||
    status >= 500
  );
}

async function sendFcmMessageWithRetry(
  endpoint: string,
  accessToken: string,
  notification: PushDelivery,
  target: FcmTarget,
  fetchImpl: typeof fetch,
  attempt = 1
): Promise<FcmSendOutcome> {
  const outcome = await sendFcmMessage(
    endpoint,
    accessToken,
    notification,
    target,
    fetchImpl
  );
  if (
    outcome.kind !== "failed" ||
    !isRetryableFcmStatus(outcome.detail.status) ||
    attempt >= FCM_SEND_MAX_ATTEMPTS
  ) {
    return outcome;
  }
  await sleep(FCM_SEND_RETRY_BASE_MS * 2 ** (attempt - 1));
  return await sendFcmMessageWithRetry(
    endpoint,
    accessToken,
    notification,
    target,
    fetchImpl,
    attempt + 1
  );
}

// Delivers one notification to a user's FCM devices. Never throws: a transport
// failure is counted so the worker job cannot be poisoned by a push outage.
// Sends sequentially because each message is a separate HTTP call and a user
// holds few devices; the access token is fetched once for the whole batch.
export async function sendFcmPush(
  notification: PushDelivery,
  targets: FcmTarget[],
  options: SendFcmOptions
): Promise<FcmPushResult> {
  const result: FcmPushResult = { failed: 0, sent: 0, unregistered: [] };
  const deliverable = targets
    .filter((target) => target.provider === "fcm" && isFcmToken(target.token))
    .slice(0, MAX_DEVICE_TARGETS_PER_USER);
  if (deliverable.length === 0) {
    return result;
  }
  if (!options.serviceAccount) {
    result.failed = deliverable.length;
    options.logger?.error("push.fcm_configuration_invalid", {
      devices: deliverable.length,
    });
    return result;
  }

  const auth = await getFcmAccessToken(options.serviceAccount, {
    cache: options.cache,
    fetchImpl: options.fetchImpl,
    now: options.now,
  });
  if (!auth) {
    // The credential is unusable (bad PEM, revoked key, Google unreachable).
    // Every device fails identically, so log once rather than per device.
    result.failed = deliverable.length;
    result.retryable = true;
    options.logger?.error("push.fcm_auth_failed", {
      devices: deliverable.length,
      projectId: options.serviceAccount.projectId,
    });
    return result;
  }
  options.onAccessToken?.(auth);

  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `${FCM_SEND_BASE}/${encodeURIComponent(options.serviceAccount.projectId)}/messages:send`;
  const deadline = Date.now() + PUSH_BATCH_BUDGET_MS;

  const sendNext = async (index: number): Promise<void> => {
    if (index >= deliverable.length) {
      return;
    }
    const target = deliverable[index];
    if (!target || Date.now() >= deadline) {
      result.failed += deliverable.length - index;
      result.retryable = true;
      options.logger?.warn("push.fcm_batch_budget_exhausted", {
        remaining: deliverable.length - index,
      });
      return;
    }
    const outcome = await sendFcmMessageWithRetry(
      endpoint,
      auth.token,
      notification,
      target,
      fetchImpl
    );
    if (outcome.kind === "sent") {
      result.sent += 1;
    } else if (outcome.kind === "unregistered") {
      result.unregistered.push(target.token);
    } else {
      result.failed += 1;
      if (isRetryableFcmStatus(outcome.detail.status)) {
        result.retryable = true;
      }
      // No token in the log: it is a capability to push to that device.
      options.logger?.warn("push.fcm_send_failed", {
        platform: target.platform,
        reason: outcome.detail.reason,
        status: outcome.detail.status,
      });
    }
    await sendNext(index + 1);
  };

  await sendNext(0);

  return result;
}
