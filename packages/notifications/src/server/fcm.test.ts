import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { NotificationRecord } from "../shared/types";
import { sendDevicePush } from "./device-push";
import {
  buildFcmMessage,
  messageForDevice,
  FCM_OAUTH_ENDPOINT,
  getFcmAccessToken,
  isFcmToken,
  parseServiceAccount,
  resolveFcmServiceAccount,
  sendFcmPush,
} from "./fcm";

function base(): NotificationRecord {
  return {
    comment: null,
    commentId: null,
    community: null,
    communityId: null,
    count: 1,
    createdAt: "2026-09-13T12:00:00.000Z",
    id: "notif-1",
    issuer: {
      avatarUrl: null,
      displayName: "Alice",
      id: "alice",
      username: "alice",
    },
    issuerId: "alice",
    post: {
      community: null,
      content: "Post body",
      id: "post-1234567890",
      isGust: false,
      parentPostId: null,
    },
    postId: "post-1234567890",
    read: false,
    recipientId: "author-1",
    type: "AMPLIFY",
  };
}

const TEST_PRIVATE_KEY = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
}).privateKey;

const TEST_SERVICE_ACCOUNT = {
  client_email: "push@test.iam.gserviceaccount.com",
  private_key: TEST_PRIVATE_KEY,
  project_id: "test-project",
};

function recordingLogger(): {
  lines: { level: string; message: string; meta?: Record<string, unknown> }[];
  logger: {
    error: (message: string, meta?: Record<string, unknown>) => void;
    info: (message: string, meta?: Record<string, unknown>) => void;
    warn: (message: string, meta?: Record<string, unknown>) => void;
  };
} {
  const lines: {
    level: string;
    message: string;
    meta?: Record<string, unknown>;
  }[] = [];
  const push =
    (level: string) => (message: string, meta?: Record<string, unknown>) => {
      lines.push({ level, message, meta });
    };
  return {
    lines,
    logger: { error: push("error"), info: push("info"), warn: push("warn") },
  };
}

describe("FCM token detection", () => {
  test("accepts an opaque FCM registration token", () => {
    expect(isFcmToken("dGhpc2lzYW5mY210b2tlbjpleGFtcGxl")).toBe(true);
  });

  test("rejects an Expo token and an empty string", () => {
    expect(isFcmToken("ExponentPushToken[aaa]")).toBe(false);
    expect(isFcmToken("")).toBe(false);
  });
});

describe("service account parsing", () => {
  test("accepts a PEM expanded into literal newlines by the container env parser", () => {
    const raw = JSON.stringify(TEST_SERVICE_ACCOUNT).replaceAll("\\n", "\n");
    expect(parseServiceAccount(raw)?.privateKey).toBe(TEST_PRIVATE_KEY);
    expect(parseServiceAccount(`'${raw}'`)?.privateKey).toBe(TEST_PRIVATE_KEY);
    expect(
      parseServiceAccount(JSON.stringify(JSON.stringify(TEST_SERVICE_ACCOUNT)))
        ?.projectId
    ).toBe("test-project");
  });
  test("parses the Firebase JSON shape and unescapes newlines", () => {
    const account = parseServiceAccount(JSON.stringify(TEST_SERVICE_ACCOUNT));
    expect(account).not.toBeNull();
    expect(account?.clientEmail).toBe("push@test.iam.gserviceaccount.com");
    expect(account?.projectId).toBe("test-project");
    expect(account?.privateKey).toContain("\n");
    expect(account?.privateKey).not.toContain("\\n");
  });

  test("normalizes an already-unescaped key", () => {
    const account = parseServiceAccount(JSON.stringify(TEST_SERVICE_ACCOUNT));
    expect(account?.privateKey.startsWith("-----BEGIN PRIVATE KEY-----")).toBe(
      true
    );
  });

  test("returns null for missing, empty, or malformed input", () => {
    expect(parseServiceAccount(null)).toBeNull();
    expect(parseServiceAccount("")).toBeNull();
    expect(parseServiceAccount("not json")).toBeNull();
    expect(parseServiceAccount("{}")).toBeNull();
    expect(
      parseServiceAccount(JSON.stringify({ client_email: "a" }))
    ).toBeNull();
  });

  test("resolves from the FCM_SERVICE_ACCOUNT_JSON env var", () => {
    expect(
      resolveFcmServiceAccount({
        FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(TEST_SERVICE_ACCOUNT),
      })
    ).not.toBeNull();
    expect(resolveFcmServiceAccount({})).toBeNull();
  });
});

describe("buildFcmMessage", () => {
  test("delivers a private DM alert with a conversation destination", () => {
    const message = buildFcmMessage(
      {
        id: "dm-1",
        payload: {
          body: "Sent you a message",
          path: "/messages?c=conversation-1",
          tag: "message:conversation-1",
          title: "Alice",
        },
        recipientId: "bob",
      },
      "token-1"
    );
    expect(message.notification).toEqual({
      body: "Sent you a message",
      title: "Alice",
    });
    expect(message.data.path).toBe("/messages?c=conversation-1");
    expect(message.android.priority).toBe("HIGH");
    expect(message.android.notification.tag).toBe("message:conversation-1");
  });
  test("maps the payload to FCM's string-only data shape", () => {
    const message = buildFcmMessage(base(), "token-1");
    expect(message.token).toBe("token-1");
    expect(message.notification.title).toBe("Alice");
    expect(message.notification.body).toBe("amplified your post");
    expect(message.data.path).toBe("/posts/post-1234567890");
    expect(message.data.notificationId).toBe("notif-1");
    expect(message.android.collapseKey).toBe("amplify:post-1234567890");
    expect(message.android.notification.tag).toBe("amplify:post-1234567890");
    // An amplify is a social signal: the quiet channel, no sound.
    expect(message.android.notification.channelId).toBe("asm-social");
    expect(message.android.notification.notificationPriority).toBe(
      "PRIORITY_LOW"
    );
    expect(message.android.notification.defaultSound).toBe(false);
  });

  test("direct messages post to the messages channel with a heads-up", () => {
    const message = buildFcmMessage(
      {
        id: "message-1",
        payload: {
          body: "Sent you a message",
          path: "/messages?c=conversation-1",
          tag: "dm:conversation-1",
          title: "Alice",
        },
        recipientId: "author-1",
      },
      "tok"
    );
    expect(message.android.notification.channelId).toBe("asm-messages");
    expect(message.android.notification.notificationPriority).toBe(
      "PRIORITY_HIGH"
    );
  });
});

describe("sendFcmPush", () => {
  // A concrete account (not the nullable parser output) keeps the tests free
  // of non-null assertions.
  const account = {
    clientEmail: "push@test.iam.gserviceaccount.com",
    privateKey: TEST_PRIVATE_KEY,
    projectId: "test-project",
  };

  test("reports undeliverable devices when the service account is unavailable", async () => {
    const result = await sendFcmPush(
      base(),
      [{ platform: "android", provider: "fcm", token: "token-1" }],
      { serviceAccount: null }
    );
    expect(result).toEqual({ failed: 1, sent: 0, unregistered: [] });
  });

  test("skips tokens belonging to another provider", async () => {
    let called = false;
    const result = await sendFcmPush(
      base(),
      [{ platform: "android", provider: "expo", token: "token-1" }],
      {
        fetchImpl: (() => {
          called = true;
          return Promise.resolve(new Response("{}"));
        }) as unknown as typeof fetch,
        serviceAccount: account,
      }
    );
    expect(called).toBe(false);
    expect(result.sent).toBe(0);
  });

  test("exchanges the assertion for a token then sends the message", async () => {
    const urls: string[] = [];
    let sentBody: unknown = null;
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("oauth2.googleapis.com")) {
        return Promise.resolve(
          Response.json({ access_token: "ya29.test", expires_in: 3600 })
        );
      }
      sentBody = JSON.parse(String(init?.body ?? "{}"));
      return Promise.resolve(Response.json({ name: "projects/x/messages/1" }));
    }) as unknown as typeof fetch;

    const result = await sendFcmPush(
      base(),
      [{ platform: "android", provider: "fcm", token: "token-1" }],
      { fetchImpl, serviceAccount: account }
    );

    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
    expect(urls[0]).toContain("oauth2.googleapis.com");
    expect(urls[1]).toBe(
      "https://fcm.googleapis.com/v1/projects/test-project/messages:send"
    );
    expect(sentBody).not.toBeNull();
  });

  test("collects UNREGISTERED tokens for pruning on a 404", async () => {
    const fetchImpl = ((input: RequestInfo | URL) => {
      if (String(input) === FCM_OAUTH_ENDPOINT) {
        return Promise.resolve(
          Response.json({ access_token: "ya29.test", expires_in: 3600 })
        );
      }
      return Promise.resolve(
        Response.json(
          {
            error: {
              details: [{ errorCode: "UNREGISTERED" }],
              status: "NOT_FOUND",
            },
          },
          { status: 404 }
        )
      );
    }) as unknown as typeof fetch;

    const result = await sendFcmPush(
      base(),
      [{ platform: "android", provider: "fcm", token: "dead-token" }],
      { fetchImpl, serviceAccount: account }
    );
    expect(result.unregistered).toEqual(["dead-token"]);
    expect(result.sent).toBe(0);
  });

  test("retries transient FCM failures", async () => {
    let sendCalls = 0;
    const fetchImpl = ((input: RequestInfo | URL) => {
      if (String(input) === FCM_OAUTH_ENDPOINT) {
        return Promise.resolve(
          Response.json({ access_token: "ya29.test", expires_in: 3600 })
        );
      }
      sendCalls += 1;
      return sendCalls === 1
        ? Promise.resolve(new Response("{}", { status: 503 }))
        : Promise.resolve(Response.json({ name: "projects/x/messages/1" }));
    }) as unknown as typeof fetch;

    const result = await sendFcmPush(
      base(),
      [{ platform: "android", provider: "fcm", token: "token-1" }],
      { fetchImpl, serviceAccount: account }
    );

    expect(sendCalls).toBe(2);
    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
  });

  test("counts a non-unregistered send error as failed", async () => {
    const fetchImpl = ((input: RequestInfo | URL) => {
      if (String(input) === FCM_OAUTH_ENDPOINT) {
        return Promise.resolve(
          Response.json({ access_token: "ya29.test", expires_in: 3600 })
        );
      }
      return Promise.resolve(new Response("{}", { status: 500 }));
    }) as unknown as typeof fetch;

    const result = await sendFcmPush(
      base(),
      [{ platform: "android", provider: "fcm", token: "token-1" }],
      { fetchImpl, serviceAccount: account }
    );
    expect(result.failed).toBe(1);
    expect(result.sent).toBe(0);
    expect(result.retryable).toBe(true);
  });

  test("does NOT prune on a 400 INVALID_ARGUMENT (payload errors share that status)", async () => {
    // A malformed token and a malformed payload both yield 400. Pruning here
    // would let one payload bug wipe every user's registration in a single
    // fan-out, so INVALID_ARGUMENT must count as a plain failure instead.
    const fetchImpl = ((input: RequestInfo | URL) => {
      if (String(input) === FCM_OAUTH_ENDPOINT) {
        return Promise.resolve(
          Response.json({ access_token: "ya29.test", expires_in: 3600 })
        );
      }
      return Promise.resolve(
        Response.json(
          {
            error: {
              details: [{ errorCode: "INVALID_ARGUMENT" }],
              message:
                "The registration token is not a valid FCM registration token",
              status: "INVALID_ARGUMENT",
            },
          },
          { status: 400 }
        )
      );
    }) as unknown as typeof fetch;

    const result = await sendFcmPush(
      base(),
      [{ platform: "android", provider: "fcm", token: "malformed" }],
      { fetchImpl, serviceAccount: account }
    );
    expect(result.unregistered).toEqual([]);
    expect(result.failed).toBe(1);
  });

  test("marks every target failed when the token exchange fails", async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response("{}", { status: 401 })
      )) as unknown as typeof fetch;

    const result = await sendFcmPush(
      base(),
      [
        { platform: "android", provider: "fcm", token: "a" },
        { platform: "android", provider: "fcm", token: "b" },
      ],
      { fetchImpl, serviceAccount: account }
    );
    expect(result.failed).toBe(2);
    expect(result.sent).toBe(0);
  });
});

describe("getFcmAccessToken", () => {
  const account = {
    clientEmail: "push@test.iam.gserviceaccount.com",
    privateKey: TEST_PRIVATE_KEY,
    projectId: "test-project",
  };

  test("returns a cached token without a network call when still fresh", async () => {
    let called = false;
    const cache = {
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      token: "cached",
    };
    const result = await getFcmAccessToken(account, {
      cache,
      fetchImpl: (() => {
        called = true;
        return Promise.resolve(Response.json({}));
      }) as unknown as typeof fetch,
    });
    expect(called).toBe(false);
    expect(result?.token).toBe("cached");
  });

  test("refreshes a token that is within the expiry skew", async () => {
    const now = Math.floor(Date.now() / 1000);
    const cache = { expiresAt: now + 10, token: "stale" };
    let called = false;
    const result = await getFcmAccessToken(account, {
      cache,
      fetchImpl: (() => {
        called = true;
        return Promise.resolve(
          Response.json({ access_token: "fresh", expires_in: 3600 })
        );
      }) as unknown as typeof fetch,
      now: () => now * 1000,
    });
    expect(called).toBe(true);
    expect(result?.token).toBe("fresh");
  });

  test("returns null when the exchange is rejected", async () => {
    const result = await getFcmAccessToken(account, {
      fetchImpl: (() =>
        Promise.resolve(
          new Response("{}", { status: 400 })
        )) as unknown as typeof fetch,
    });
    expect(result).toBeNull();
  });
});

describe("FCM send logging", () => {
  const account = {
    clientEmail: "push@test.iam.gserviceaccount.com",
    privateKey: TEST_PRIVATE_KEY,
    projectId: "test-project",
  };

  test("logs a send failure with status and reason but never the token", async () => {
    const { lines, logger } = recordingLogger();
    const fetchImpl = ((input: RequestInfo | URL) => {
      if (String(input) === FCM_OAUTH_ENDPOINT) {
        return Promise.resolve(
          Response.json({ access_token: "ya29.test", expires_in: 3600 })
        );
      }
      return Promise.resolve(new Response("{}", { status: 500 }));
    }) as unknown as typeof fetch;

    await sendFcmPush(
      base(),
      [{ platform: "android", provider: "fcm", token: "SECRET-DEVICE-TOKEN" }],
      { fetchImpl, logger, serviceAccount: account }
    );

    const failure = lines.find((l) => l.message === "push.fcm_send_failed");
    expect(failure?.level).toBe("warn");
    expect(failure?.meta?.status).toBe(500);
    expect(failure?.meta?.platform).toBe("android");
    // The token is a capability to push to that device: never logged.
    expect(JSON.stringify(lines)).not.toContain("SECRET-DEVICE-TOKEN");
  });

  test("logs an auth failure once for the whole batch", async () => {
    const { lines, logger } = recordingLogger();
    const fetchImpl = (() =>
      Promise.resolve(
        new Response("{}", { status: 401 })
      )) as unknown as typeof fetch;

    await sendFcmPush(
      base(),
      [
        { platform: "android", provider: "fcm", token: "a" },
        { platform: "android", provider: "fcm", token: "b" },
      ],
      { fetchImpl, logger, serviceAccount: account }
    );

    const authFailures = lines.filter(
      (l) => l.message === "push.fcm_auth_failed"
    );
    expect(authFailures.length).toBe(1);
    expect(authFailures[0]?.meta?.devices).toBe(2);
  });

  test("does not log when every send succeeds", async () => {
    const { lines, logger } = recordingLogger();
    const fetchImpl = ((input: RequestInfo | URL) => {
      if (String(input) === FCM_OAUTH_ENDPOINT) {
        return Promise.resolve(
          Response.json({ access_token: "ya29.test", expires_in: 3600 })
        );
      }
      return Promise.resolve(Response.json({ name: "projects/x/messages/1" }));
    }) as unknown as typeof fetch;

    await sendFcmPush(
      base(),
      [{ platform: "android", provider: "fcm", token: "token-1" }],
      { fetchImpl, logger, serviceAccount: account }
    );
    expect(lines.length).toBe(0);
  });
});

test("mounted push credentials rotate without reusing a cached OAuth token", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "asm-fcm-"));
  const file = path.join(dir, "account");
  const inline = process.env.FCM_SERVICE_ACCOUNT_JSON;
  const previous = process.env.FCM_SERVICE_ACCOUNT_FILE;
  const tokens: string[] = [];
  let issued = 0;
  const delayed = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<boolean>();
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === FCM_OAUTH_ENDPOINT) {
      issued += 1;
      if (issued === 2) {
        started.resolve(true);
        return delayed.promise;
      }
      return Promise.resolve(
        Response.json({ access_token: `test-${issued}`, expires_in: 3600 })
      );
    }
    tokens.push(new Headers(init?.headers).get("authorization") ?? "");
    return Promise.resolve(Response.json({ name: "projects/x/messages/1" }));
  }) as typeof fetch;
  const send = () =>
    sendDevicePush(
      base(),
      [{ platform: "android", provider: "fcm", token: "token-1" }],
      { fetchImpl }
    );
  try {
    delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    process.env.FCM_SERVICE_ACCOUNT_FILE = file;
    const raw = JSON.stringify(TEST_SERVICE_ACCOUNT);
    expect(resolveFcmServiceAccount()).toBeNull();
    expect(
      resolveFcmServiceAccount({ FCM_SERVICE_ACCOUNT_FILE: dir })
    ).toBeNull();
    writeFileSync(file, " ".repeat(65_537) + raw);
    expect(resolveFcmServiceAccount()).toBeNull();
    writeFileSync(file, raw);
    expect(
      resolveFcmServiceAccount({
        FCM_SERVICE_ACCOUNT_FILE: file,
        FCM_SERVICE_ACCOUNT_JSON: raw,
      })
    ).toBeNull();
    await send();
    await send();
    writeFileSync(
      file,
      JSON.stringify({ ...TEST_SERVICE_ACCOUNT, project_id: "second-project" })
    );
    const pending = send();
    await started.promise;
    writeFileSync(
      file,
      JSON.stringify({ ...TEST_SERVICE_ACCOUNT, project_id: "third-project" })
    );
    await send();
    delayed.resolve(
      Response.json({ access_token: "test-2", expires_in: 3600 })
    );
    await pending;
    await send();
    writeFileSync(file, "invalid");
    await send();
    expect(tokens).toEqual([
      "Bearer test-1",
      "Bearer test-1",
      "Bearer test-3",
      "Bearer test-2",
      "Bearer test-3",
    ]);
  } finally {
    if (inline === undefined) {
      delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    } else {
      process.env.FCM_SERVICE_ACCOUNT_JSON = inline;
    }
    if (previous === undefined) {
      delete process.env.FCM_SERVICE_ACCOUNT_FILE;
    } else {
      process.env.FCM_SERVICE_ACCOUNT_FILE = previous;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Android shows the matching status glyph and a public video poster with a private lock screen", () => {
  const previous = process.env.APP_URL;
  try {
    process.env.APP_URL = "https://social.example";
    const message = buildFcmMessage(
      {
        ...base(),
        type: "AMPLIFY",
        allowPublicPreview: true,
        preview: {
          text: "First platform teaser",
          media: { id: "clip-1", type: "VIDEO", count: 1 },
        },
      },
      "token"
    );
    expect(message.notification.image).toBe(
      "https://social.example/api/media/clip-1?thumb=1"
    );
    expect(message.notification.body).toContain("First platform teaser");
    expect(message.android.notification).toMatchObject({
      visibility: "PRIVATE",
      icon: "asm_notice_upvote",
      channelId: "asm-social",
    });
  } finally {
    if (previous === undefined) {
      delete process.env.APP_URL;
    } else {
      process.env.APP_URL = previous;
    }
  }
});

test("only enrolled Android DM clients receive opaque data without an OS alert", () => {
  const target = {
    platform: "android-local-preview",
    token: "token-1",
    provider: "fcm",
  };
  const alert = {
    id: "dm-1",
    recipientId: "reader",
    payload: {
      title: "Private sender",
      body: "Private text",
      path: "/messages",
      tag: "messages",
      focus: "nonce.digest",
    },
  };
  const next = messageForDevice(alert, target);
  expect(next).not.toHaveProperty("notification");
  expect(next.android).toEqual({ priority: "HIGH", ttl: "86400s" });
  expect(next.data).toEqual({
    notificationId: "dm-1",
    path: "/messages",
    focus: "nonce.digest",
    localMessage: "1",
    channelId: expect.any(String),
  });
  expect(messageForDevice(alert, { ...target, platform: "android" })).toEqual(
    buildFcmMessage(alert, target.token)
  );
  expect(messageForDevice(base(), target)).toEqual(
    buildFcmMessage(base(), target.token)
  );
});
