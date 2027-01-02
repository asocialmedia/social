import { afterAll, expect, mock, test } from "bun:test";

import { wrapRootKeyForPeer } from "@/features/messages/lib/client";
import {
  encryptMessage,
  exportPrivateKeyJwk,
  exportPublicKeyJwk,
  generateIdentityKeyPair,
  generateRootKey,
  publicKeyJwkToBase64,
} from "@/features/messages/lib/crypto";

const show = mock((..._args: unknown[]) => Promise.resolve());
const avatar = { width: 160 };
const sender = generateIdentityKeyPair();
const viewer = generateIdentityKeyPair();
let locked = false;
const originalFetch = globalThis.fetch;
let receive: (payload: {
  data: { data: Record<string, string> };
}) => Promise<void>;

mock.module("expo", () => ({ requireOptionalNativeModule: () => ({ show }) }));
mock.module("expo-image", () => ({
  Image: { loadAsync: () => Promise.resolve(avatar) },
}));
mock.module("expo-task-manager", () => ({
  defineTask: (_name: string, handler: typeof receive) => {
    receive = handler;
  },
}));
mock.module("react-native", () => ({
  AppState: { currentState: "background" },
  Platform: { OS: "android" },
}));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: {
    getCookie: () => Promise.resolve("session=viewer"),
    getSession: () => Promise.resolve({ data: { user: { id: "viewer" } } }),
  },
}));
mock.module("@/lib/installation/install-fetch", () => ({
  installFetchInterceptor: () => {},
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.test",
}));
mock.module("@/features/messages/lib/secure-key-store", () => ({
  secureMessageKeyStore: {
    getPrivateKey: () =>
      Promise.resolve(locked ? null : exportPrivateKeyJwk(viewer.privateKey)),
  },
}));
await import("./message-task");
afterAll(() => {
  globalThis.fetch = originalFetch;
});

test("background DM uses only the inbox and local key, then updates the avatar silently", async () => {
  const root = generateRootKey();
  const wrap = await wrapRootKeyForPeer(
    sender.privateKey,
    publicKeyJwkToBase64(exportPublicKeyJwk(viewer.publicKey)),
    "room",
    root
  );
  const ciphertext = await encryptMessage(root, "sender", 0, "room", {
    type: "text",
    content: "A private message",
  });
  const item = {
    unreadCount: 1,
    lastMessage: {
      ...ciphertext,
      id: "incoming",
      senderId: "sender",
      createdAt: "2026-01-01",
    },
    conversation: {
      type: "DM",
      id: "room",
      members: [
        { userId: "viewer", user: { id: "viewer" } },
        {
          userId: "sender",
          user: {
            displayName: "Sam",
            avatarUrl: "/avatar/sam",
            messageIdentity: {
              publicKey: publicKeyJwkToBase64(
                exportPublicKeyJwk(sender.publicKey)
              ),
            },
          },
        },
      ],
      keys: [
        {
          ownerUserId: "viewer",
          encryptedKey: wrap.ciphertext,
          iv: wrap.iv,
          version: 1,
        },
      ],
    },
  };
  const requests: string[] = [];
  globalThis.fetch = Object.assign(
    (url: RequestInfo | URL) => {
      requests.push(String(url));
      return Promise.resolve(Response.json({ items: [item] }));
    },
    { preconnect: originalFetch.preconnect }
  );
  const incoming = {
    data: {
      data: {
        localMessage: "1",
        channelId: "asm-messages",
        notificationId: "incoming",
        path: "/messages",
      },
    },
  };
  await receive(incoming);
  expect(requests).toEqual(["https://example.test/api/messages/conversations"]);
  expect(show.mock.calls).toEqual([
    ["incoming", "asm-messages", "Sam", "A private message", null, false],
    ["incoming", "asm-messages", "Sam", "A private message", avatar, true],
  ]);
  show.mockClear();
  locked = true;
  await receive(incoming);
  expect(show.mock.calls).toEqual([
    [
      "incoming",
      "asm-messages",
      "Asocialmedia",
      "You have a new message",
      null,
      false,
    ],
  ]);
});
