import { afterAll, expect, mock, test } from "bun:test";

import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: { id: "viewer" } }),
}));
mock.module("@/components/messages/message-identity-provider", () => ({
  useMessagesIdentity: () => ({ recoveryGeneration: 1 }),
}));
mock.module("@/lib/messages/offline-search-worker-client", () => ({
  offlineSearchWorkerClient: { clearConversation: mock() },
}));
mock.module("./incognito-introduction", () => ({
  hasSeenIncognitoIntroduction: () => true,
  acknowledgeIncognitoIntroduction: mock(),
  IncognitoIntroduction: () => null,
}));
const { ChatLifecycleBoundary } = await import("./chat-lifecycle-context");
const { useChatLifecycle } = await import("./chat-lifecycle-state");
const { useConversationHistory } = await import("./use-conversation-history");

function Thread() {
  const { opening } = useChatLifecycle();
  const { data } = useConversationHistory("room", opening);
  const detail = useQuery({
    queryKey: ["detail"],
    queryFn: ({ signal }) => opening.detail(signal),
  });
  return (
    <span>
      {detail.data?.conversation.id} {data?.pages[0]?.messages[0]?.id}
    </span>
  );
}
const dom = new Window({ url: "https://asm.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  EventSource: class extends EventTarget {
    close = mock();
  },
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}
afterAll(async () => {
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("cold history stays outside the cache until lifecycle authorizes display", async () => {
  const client = new QueryClient();
  const node = document.createElement("div");
  const root = createRoot(node);
  const originalFetch = globalThis.fetch;
  const lifecycle = Promise.withResolvers<Response>();
  const requests: string[] = [];
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const path = String(input).replace("/api/messages/conversations/room", "");
    requests.push(path);
    if (path === "/lifecycle") {
      return lifecycle.promise;
    }
    return Promise.resolve(
      Response.json(
        path === ""
          ? { conversation: { id: "room", members: [] } }
          : {
              messages: [{ id: "newest", createdAt: new Date() }],
              nextCursor: null,
              previousCursor: null,
            }
      )
    );
  }) as typeof fetch;
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <ChatLifecycleBoundary conversationId="room" onBack={mock()}>
            <Thread />
          </ChatLifecycleBoundary>
        </QueryClientProvider>
      );
      await Bun.sleep(0);
    });
    expect(requests.toSorted()).toEqual([
      "",
      "/lifecycle",
      "/messages?limit=100",
    ]);
    expect(node.textContent).toContain("Opening conversation");
    expect(client.getQueryData(["messages", "room"])).toBeUndefined();
    await act(async () => {
      lifecycle.resolve(
        Response.json({ activeSession: null, clearedAt: null, notices: [] })
      );
      await Bun.sleep(10);
    });
    await act(() => Bun.sleep(10));
    expect(node.textContent).toContain("room newest");
    expect(requests).toHaveLength(3);
    globalThis.fetch = Object.assign(
      () => Promise.resolve(new Response("Forbidden", { status: 403 })),
      { preconnect: originalFetch.preconnect }
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["chat-lifecycle"] });
      await Bun.sleep(10);
    });
    expect(node.textContent).not.toContain("room newest");
    expect(node.textContent).toContain("Retry");
  } finally {
    await act(() => root.unmount());
    globalThis.fetch = originalFetch;
    client.clear();
  }
});
