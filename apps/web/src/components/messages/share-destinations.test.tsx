import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

mock.module("./message-identity-provider", () => ({
  MessageIdentityProvider: () => null,
}));
mock.module("./message-share-picker", () => ({
  MessageSharePicker: () => null,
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

test("community sharing shows the destination logo and post before sending", async () => {
  const dom = new Window();
  const community = {
    slug: "studio",
    name: "Studio",
    avatarUrl: "/studio.png",
  };
  const writes: string[] = [];
  const fetchMock = (path: string, options: RequestInit) => {
    if (path === "/api/communities/chat-inbox") {
      return Promise.resolve(Response.json({ communities: [{ community }] }));
    }
    if (path === "/api/communities/studio/chat/channels") {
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
    return Promise.resolve(Response.json({ method: options.method }));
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
  try {
    await act(() =>
      root.render(
        <ShareDestinations
          postId="example"
          preview="Morning light"
          url={url}
          close={close}
        />
      )
    );
    await click("Communities");
    await click("Studio");
    await click("general");
    expect(host.querySelector("[data-avatar]")?.dataset.avatar).toBe(
      "/studio.png"
    );
    expect(host.textContent).toContain("a/studio");
    expect(host.textContent).toContain("Morning light");
    expect(host.textContent).not.toContain(url);
    expect(writes).toEqual([]);
    await click("Send to channel");
    expect(writes).toEqual([
      "/api/communities/studio/chat/rooms/room/messages",
    ]);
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
