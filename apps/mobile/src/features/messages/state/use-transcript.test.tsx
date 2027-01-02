import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";

import type { SessionRefreshResult } from "../../auth/lib/session-connection";
import type { MessageStreamOptions } from "../lib/realtime";
import type { ThreadOpeningReads } from "./thread-opening-reads";
import { transcriptStore } from "./transcript-store";
import type { TranscriptBinding } from "./use-messages-data";

const refreshSession = mock((): Promise<SessionRefreshResult> =>
  Promise.resolve({ status: "valid", sessionId: "session" })
);
const getCookie = mock(() => Promise.resolve("cookie"));
const signOut = mock(async () => {});
const invalidateKeys = () => {};
let stream: MessageStreamOptions;
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie, signOut },
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({
    user: { id: "me" },
    sessionId: "session",
    refresh: refreshSession,
  }),
}));
mock.module("./message-cache", () => ({ hydrateMessageCache: async () => {} }));
mock.module("./message-identity", () => ({
  useMessagesIdentity: () => ({
    identity: { publicKey: "fixture" },
    invalidateKeys,
  }),
}));
mock.module("./use-messages-foreground", () => ({
  useMessagesForeground: () => true,
}));
mock.module("./use-view-once-receipt", () => ({
  invalidateViewOnceReceipt: () => {},
}));
mock.module("./unread-message-store", () => ({
  unreadMessageStore: { subscribeActivity: () => () => {} },
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://fixture.invalid",
}));
mock.module("@/lib/network/connectivity", () => ({
  useConnectivity: () => false,
}));
mock.module("../lib/realtime", () => ({
  readMessageStream: (options: MessageStreamOptions) => {
    stream = options;
    return Promise.resolve();
  },
}));
mock.module("expo/fetch", () => ({
  fetch: () => {
    throw new Error("unexpected fetch");
  },
}));

const { useTranscript, useConversationList } =
  await import("./use-messages-data");
const emptyPage = { messages: [], previousCursor: null };
const originalFetch = globalThis.fetch;
const originals = new Map<string, PropertyDescriptor | undefined>();
let binding: TranscriptBinding;
let root: ReturnType<typeof createRoot>;
const history = mock(() => Promise.resolve(Response.json(emptyPage)));
const detail = mock(() => Promise.resolve(Response.json({}, { status: 503 })));

async function flush(action: () => void) {
  await act(() => Promise.resolve(action()));
}

function Probe({
  id = "chat",
  opening,
}: {
  id?: string;
  opening?: ThreadOpeningReads;
}) {
  const result = useTranscript(id, true, opening);
  useEffect(() => {
    binding = result;
  }, [result]);
  return null;
}

beforeEach(() => {
  const dom = new Window();
  for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  root = createRoot(document.createElement("div"));
  refreshSession.mockClear();
  getCookie.mockClear();
  history.mockClear();
  detail.mockClear();
  globalThis.fetch = Object.assign((input: unknown) => {
    const url = String(input);
    if (url.endsWith("/messages?limit=30")) {
      return history();
    }
    if (url.includes("/changes")) {
      return Promise.resolve(Response.json({ changes: [], hasMore: false }));
    }
    return detail();
  }, originalFetch);
});

afterEach(async () => {
  await flush(() => root.unmount());
  transcriptStore.clearAll();
  globalThis.fetch = originalFetch;
  for (const [key, previous] of originals) {
    if (previous) {
      Object.defineProperty(globalThis, key, previous);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("an authorized opening uses the staged page once and requests live data on refresh", async () => {
  const opening = {
    takePage: mock(() => Promise.resolve(emptyPage)),
    takeDetail: () => {
      throw new Error("Only the thread screen reads conversation details");
    },
  };
  await flush(() => root.render(<Probe opening={opening} />));
  expect(opening.takePage).toHaveBeenCalledTimes(1);
  expect(history).not.toHaveBeenCalled();
  expect(binding.snapshot.initialLoaded).toBe(true);
  await flush(() => binding.refresh());
  expect(opening.takePage).toHaveBeenCalledTimes(1);
  expect(history).toHaveBeenCalledTimes(1);
});

test("a fresh cached mount subscribes then reconciles on every connection and explicit refresh", async () => {
  transcriptStore.setPages("chat", emptyPage);
  await flush(() => root.render(<Probe />));
  expect(history).toHaveBeenCalledTimes(0);
  await flush(() => stream.onConnect?.(false));
  expect(history).toHaveBeenCalledTimes(1);
  expect(binding.detailRevision).toBe(0);
  await flush(() => stream.onConnect?.(true));
  expect(binding.detailRevision).toBe(1);
  expect(history).toHaveBeenCalledTimes(2);
  await flush(() => binding.refresh());
  expect(history).toHaveBeenCalledTimes(3);
});

test("reconnect and refresh while a page is pending queue a single follow-up", async () => {
  const first = Promise.withResolvers<Response>();
  history.mockImplementationOnce(() => first.promise);
  await flush(() => root.render(<Probe />));
  expect(history).toHaveBeenCalledTimes(1);
  await flush(() => stream.onConnect?.(true));
  await flush(() => binding.refresh());
  expect(history).toHaveBeenCalledTimes(1);
  await flush(() => first.resolve(Response.json(emptyPage)));
  expect(history).toHaveBeenCalledTimes(2);
  expect(binding.snapshot.initialLoaded).toBe(true);
});

test("a history page is independent of the screen's receipt lookup", async () => {
  await flush(() => root.render(<Probe />));
  expect(history).toHaveBeenCalledTimes(1);
  expect(detail).not.toHaveBeenCalled();
  expect(binding.snapshot.initialLoaded).toBe(true);
  expect(binding.snapshot.error).toBeNull();
});

test("stream auth failure revalidates the session instead of signing out", async () => {
  await flush(() => root.render(<Probe />));
  await flush(() => stream.onUnauthorized?.());
  expect(signOut).not.toHaveBeenCalled();
  expect(refreshSession).toHaveBeenCalledTimes(1);
});

test("a late page and old stream callback cannot repopulate a previous thread", async () => {
  const first = Promise.withResolvers<Response>();
  history.mockImplementationOnce(() => first.promise);
  await flush(() => root.render(<Probe />));
  const oldStream = stream;
  await flush(() => root.render(<Probe id="other" />));
  await flush(() => {
    first.resolve(Response.json(emptyPage));
    oldStream.onEvent({
      conversationId: "chat",
      kind: "message.created",
      message: { id: "late", senderId: "me", ratchetIndex: 1 },
    });
  });
  expect(transcriptStore.getSnapshot("chat").initialLoaded).toBe(false);
  transcriptStore.setPages("chat", emptyPage);
  expect(transcriptStore.getSnapshot("chat").messages).toEqual([]);
  expect(binding.snapshot.initialLoaded).toBe(true);
});

test("a failed credential read can be retried without remounting", async () => {
  getCookie.mockRejectedValueOnce(new Error("secure store unavailable"));
  await flush(() => root.render(<Probe />));
  expect(binding.snapshot.loading).toBe(false);
  expect(binding.snapshot.error).toBeTruthy();
  expect(binding.snapshot.initialLoaded).toBe(false);
  expect(history).not.toHaveBeenCalled();
  await flush(() => binding.refresh());
  expect(history).toHaveBeenCalledTimes(1);
  expect(binding.snapshot.error).toBeNull();
  expect(binding.snapshot.initialLoaded).toBe(true);
});

test("an empty cookie exposes an inbox retry and recovery uses the new credential", async () => {
  let list: ReturnType<typeof useConversationList> | undefined;
  function Inbox() {
    const result = useConversationList();
    useEffect(() => {
      list = result;
    }, [result]);
    return null;
  }
  getCookie.mockResolvedValueOnce("");
  detail.mockResolvedValueOnce(
    Response.json({
      conversations: [],
      hasMore: false,
      items: [],
      nextCursor: null,
    })
  );
  await flush(() => root.render(<Inbox />));
  expect(list?.loading).toBe(false);
  expect(list?.error).toBeTruthy();
  await flush(() => list?.refresh());
  expect(detail).toHaveBeenCalledTimes(1);
  expect(list?.error).toBeNull();
});

test("a reload can restore an optimistic delete, while a later delete wins over an older read", async () => {
  const row = {
    ciphertext: "text",
    createdAt: new Date().toISOString(),
    deletedAt: null,
    editedAt: null,
    conversationId: "chat",
    id: "mid",
    iv: "iv",
    ratchetIndex: 1,
    revision: 1,
    senderId: "me",
  };
  const page = { messages: [row], previousCursor: null };
  transcriptStore.setPages("chat", page);
  await flush(() => root.render(<Probe />));
  const inFlight = Promise.withResolvers<Response>();
  history.mockImplementationOnce(() => inFlight.promise);
  await flush(() => binding.refresh());
  await flush(() =>
    transcriptStore.applyMessageDeleted("chat", "mid", new Date())
  );
  await flush(() => inFlight.resolve(Response.json(page)));
  expect(binding.snapshot.messages[0]?.deletedAt).toBeTruthy();
  history.mockResolvedValueOnce(Response.json(page));
  await flush(() => binding.loadNewest());
  expect(binding.snapshot.messages[0]?.deletedAt).toBeNull();
});

test("a rejected stream rereads its credential with bounded backoff and resets after greeting", async () => {
  const originalTimeout = globalThis.setTimeout;
  const retries: { delay: number; run: () => void }[] = [];
  globalThis.setTimeout = Object.assign(
    ((run: () => void, delay: number) => {
      if (delay >= 1000 && delay < 15_000) {
        retries.push({ delay, run });
        return originalTimeout(() => {}, 60_000);
      }
      return originalTimeout(run, delay);
    }) as typeof setTimeout,
    originalTimeout
  );
  try {
    await flush(() => root.render(<Probe />));
    const refuse = async (delay: number) => {
      const previous = stream;
      await flush(() => stream.onUnauthorized?.());
      expect(stream).toBe(previous);
      expect(retries).toHaveLength(1);
      const retry = retries.shift();
      expect(retry?.delay).toBe(delay);
      getCookie.mockResolvedValueOnce("renewed");
      await flush(() => retry?.run());
      expect(previous.signal?.aborted).toBe(true);
      expect(stream.cookie).toBe("renewed");
    };
    await refuse(1000);
    await refuse(2000);
    await refuse(4000);
    await flush(() => stream.onUnauthorized?.());
    expect(retries).toHaveLength(0);
    expect(binding.snapshot.error).toBeTruthy();
    await flush(() => binding.refresh());
    await flush(() => stream.onConnect?.(false));
    await flush(() => stream.onUnauthorized?.());
    expect(retries[0]?.delay).toBe(1000);
    await flush(() => root.render(<Probe id="other" />));
    const current = stream;
    await flush(() => retries.shift()?.run());
    expect(stream).toBe(current);
    refreshSession.mockResolvedValueOnce({ status: "expired" });
    await flush(() => stream.onUnauthorized?.());
    refreshSession.mockResolvedValueOnce({
      status: "valid",
      sessionId: "replacement",
    });
    await flush(() => stream.onUnauthorized?.());
    expect(retries).toHaveLength(0);
    expect(signOut).not.toHaveBeenCalled();
  } finally {
    globalThis.setTimeout = originalTimeout;
  }
});
