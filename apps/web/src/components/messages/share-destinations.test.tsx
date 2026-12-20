import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

mock.module("./message-identity-provider", () => ({
  MessageIdentityProvider: ({ children }: { children: ReactNode }) => children,
  useMessagesIdentity: () => ({ privateKey: {}, status: "ready" }),
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: { id: "me" } }),
}));
mock.module("@/lib/messages/use-message-user-search", () => ({
  useMessageUserSearch: () => ({ results: [], searching: false }),
}));
const createConversation = mock((id: string) =>
  Promise.resolve({ conversation: { id } })
);
let failAda = true;
const sendEncryptedMessage = mock((id: string) => {
  if (id === "Ada" && failAda) {
    failAda = false;
    return Promise.reject(new Error("offline"));
  }
  return Promise.resolve({ id: "sent" });
});
mock.module("@/lib/messages/client", () => ({
  createConversation,
  MessagesApiError: Error,
  ensureConversationKeys: () => new Uint8Array(32),
  fetchConversationDetail: () => ({ mySentCount: 1 }),
  fetchConversationList: mock(),
  sendEncryptedMessage,
}));
mock.module("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: {
      items: ["Ada", "Kim"].map((name, index) => ({
        shareScore: index,
        conversation: {
          type: "DM",
          members: [
            { userId: "me" },
            {
              userId: name,
              user: {
                id: name,
                displayName: name,
                username: name.toLowerCase(),
                avatarUrl: `/${name}.png`,
              },
            },
          ],
        },
      })),
    },
  }),
}));
mock.module("@/lib/communities/chat-features", () => ({
  communityChatUiEnabled: true,
}));
mock.module("@/components/layouts/user/user-avatar", () => ({
  default: ({ avatarUrl }: { avatarUrl: string }) => (
    <span data-avatar={avatarUrl} />
  ),
}));
mock.module("@/lib/gooey-toast", () => ({ toast: () => {} }));
const { ShareDestinations } = await import("./share-destinations");

test("mixed chat sharing retains selections, waits for Send and retries only failed destinations", async () => {
  const dom = new Window();
  const community = {
    slug: "studio",
    name: "Studio",
    avatarUrl: "/studio.png",
  };
  const writes: string[] = [];
  const completion = Promise.withResolvers<boolean>();
  const fetchMock = (path: string, options: RequestInit) => {
    if (path === "/api/communities/chat-inbox?share=1") {
      return Promise.resolve(Response.json({ communities: [{ community }] }));
    }
    if (path === "/api/communities/studio/chat/channels?share=1") {
      return Promise.resolve(
        Response.json({
          permissions: { canRead: true, canSend: true, isMember: true },
          channels: [
            {
              id: "room",
              name: "general",
              kind: "CHANNEL",
              channelType: "TEXT",
            },
          ],
        })
      );
    }
    writes.push(path);
    return completion.promise.then(() =>
      Response.json({ method: options.method })
    );
  };
  const globals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    document: dom.document,
    window: dom,
    fetch: fetchMock,
  })) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host as unknown as HTMLElement);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((item) =>
      item.textContent.includes(label)
    );
    if (!button) {
      throw new Error(`Missing button ${label}`);
    }
    await act(async () => {
      button.click();
      await Bun.sleep(5);
    });
  };
  const url = "https://asocialmedia.cc/posts/example";
  const close = mock(() => {});
  function Picker() {
    const [pending, setPending] = useState(false);
    const attempts = useMemo(() => new Map<string, string>(), []);
    return (
      <ShareDestinations
        pending={pending}
        setPending={setPending}
        attempts={attempts}
        postId="example"
        author={{
          name: "Nova",
          handle: "nova",
          network: "Bluesky",
          avatarUrl: "/nova.png",
        }}
        preview={"Morning\n\nlight"}
        url={url}
        close={close}
      />
    );
  }
  try {
    await act(() => root.render(<Picker />));
    expect(
      [...host.querySelectorAll("button[aria-label*='@']")].map(
        (b) => b.textContent
      )
    ).toEqual(["Kim@kim", "Ada@ada"]);
    expect(host.querySelector('[aria-label="Optional caption"]')).toBeNull();
    await click("Kim");
    expect(
      host.querySelector('[aria-label="Optional caption"]')
    ).not.toBeNull();
    await click("Kim");
    expect(host.querySelector('[aria-label="Optional caption"]')).toBeNull();
    await click("Kim");
    await click("Ada");
    expect(createConversation).not.toHaveBeenCalled();
    await click("Communities");
    expect(
      host
        .querySelector("button[aria-label='Studio a/studio']")
        ?.parentElement?.classList.contains("grid")
    ).toBe(true);
    await click("Studio");
    await click("general");
    expect(
      host.querySelector('[data-avatar="/studio.png"]')?.dataset.avatar
    ).toBe("/studio.png");
    expect(host.textContent).toContain("a/studio");
    expect(host.textContent).toContain("Morning light");
    expect(host.querySelector("article svg")).not.toBeNull();
    expect(host.querySelector("article")?.textContent).toContain(
      "Nova@novaBluesky"
    );
    expect(host.querySelector("article [data-avatar]")?.dataset.avatar).toBe(
      "/nova.png"
    );
    expect(host.textContent).not.toContain(url);
    expect(writes).toEqual([]);
    expect(host.querySelector('[aria-label="Remove Kim"]')).not.toBeNull();
    expect(
      host.querySelector('[aria-label="Remove a/studio · #general"]')
    ).not.toBeNull();
    await click("Send to 3 chats");
    expect(sendEncryptedMessage.mock.calls.map(([id]) => id)).toEqual([
      "Kim",
      "Ada",
    ]);
    expect(
      [...host.querySelectorAll("button")].find((button) =>
        button.textContent.includes("People")
      )?.disabled
    ).toBe(true);
    expect(close).not.toHaveBeenCalled();
    await act(async () => {
      completion.resolve(true);
      await Bun.sleep(5);
    });
    expect(writes).toEqual([
      "/api/communities/studio/chat/rooms/room/messages",
    ]);
    expect(close).not.toHaveBeenCalled();
    expect(host.querySelector('[aria-label="Remove Kim"]')).toBeNull();
    expect(host.querySelector('[aria-label="Remove Ada"]')).not.toBeNull();
    await click("People");
    expect(
      host
        .querySelector('button[aria-label="Kim @kim"]')
        ?.hasAttribute("disabled")
    ).toBe(true);
    await click("Retry");
    expect(sendEncryptedMessage.mock.calls.map(([id]) => id)).toEqual([
      "Kim",
      "Ada",
      "Ada",
    ]);
    expect(writes).toHaveLength(1);
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
    await dom.happyDOM.close();
    for (const [key, descriptor] of globals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});
