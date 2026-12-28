import { afterAll, expect, mock, test } from "bun:test";

import { blueskyThread } from "@asm/protocols/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const dom = new Window({ url: "http://localhost:3000" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  Event: dom.Event,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  ResizeObserver: dom.ResizeObserver,
  HTMLInputElement: dom.HTMLInputElement,
  HTMLFormElement: dom.HTMLFormElement,
  HTMLElement: dom.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  navigator: dom.navigator,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}
const { createRoot } = await import("react-dom/client");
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
const pack = "at://team.example.org/app.bsky.graph.starterpack/nature";
const feed = "at://team.example.org/app.bsky.feed.generator/field-notes";
const saves: string[][] = [];
const reads: string[] = [];
mock.module("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: { id: "tester" } }),
}));
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings() {
    const [pins, setPins] = useState<string[]>([]);
    return {
      ready: true,
      scope: "test",
      settings: { preferences: { blueskyFeeds: pins } },
      save({ blueskyFeeds }: { blueskyFeeds: string[] }, onSaved?: () => void) {
        saves.push(blueskyFeeds);
        setPins(blueskyFeeds);
        onSaved?.();
      },
    };
  },
}));
mock.module("./bluesky-post-card", () => ({ BlueskyPostCard: () => null }));
mock.module("@/lib/protocols/read-resource", () => ({
  readProtocolResource: (url: string) => {
    reads.push(url);
    return Promise.resolve(
      url.includes("?pack=")
        ? {
            uri: pack,
            name: "Nature",
            members: [
              { id: "one", handle: "one.example.org" },
              { id: "two", handle: "two.example.org" },
            ],
          }
        : { items: [], cursor: null }
    );
  },
}));
const { BlueskyCollections } = await import("./bluesky-collections");
const { BlueskyCrosspost } = await import("../posts/editor/bluesky-crosspost");
const { MastodonConnectCard } =
  await import("../settings/mastodon-connect-card");

test("Mastodon uses the shared branded card and defers server entry until connect", () => {
  const client = new QueryClient();
  client.setQueryData(["mastodon-connection", "tester"], {
    connected: false,
    handle: "",
  });
  const render = () =>
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MastodonConnectCard userId="tester" emailVerified />
      </QueryClientProvider>
    );
  try {
    const card = render();
    expect(card).toContain("network-connection-mastodon");
    expect(card).toContain("Connect Mastodon");
    expect(card).not.toContain("<input");
    client.setQueryData(["mastodon-connection", "tester"], {
      connected: true,
      handle: "sam@example.org",
    });
    expect(render()).toContain("@sam@example.org");
    expect(render()).toContain("Disconnect");
  } finally {
    client.clear();
  }
});

test("thread preview pages, collapses, and follows edits and consent", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const draw = (content: string, enabled = true) =>
    act(() => {
      root.render(
        <BlueskyCrosspost
          thread={blueskyThread(content)}
          enabled={enabled}
          disabled={false}
          attachments
          onChange={() => {}}
        />
      );
    });
  const draft = `${"x".repeat(298)} last post`;
  try {
    await draw(draft, false);
    expect(host.textContent).not.toContain("Post 1 of 2");
    await draw(draft);
    expect(host.textContent).toContain("298/300");
    expect(host.textContent).toContain("Attachments stay on ASM");
    await act(() => {
      host
        .querySelector<HTMLButtonElement>('[aria-label="Next Bluesky post"]')
        ?.click();
    });
    expect(host.textContent).toContain("Post 2 of 2");
    expect(host.textContent).toContain("last post");
    await draw("short draft");
    expect(host.textContent).toContain("short draft");
    await act(() => {
      host.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.click();
    });
    expect(host.textContent).not.toContain("short draft");
    expect(
      host.querySelector("[role=switch]")?.getAttribute("aria-checked")
    ).toBe("true");
  } finally {
    await act(() => root.unmount());
  }
});

test("feed preview does not save until pinned, and pack import only submits checked members", async () => {
  const original = globalThis.fetch;
  const sent: string[] = [];
  globalThis.fetch = Object.assign(
    (_input: URL | Request | string, init?: RequestInit) => {
      sent.push(String(init?.body));
      return Promise.resolve(
        Response.json({ followed: 1, skipped: 0, full: false })
      );
    },
    { preconnect: original.preconnect }
  );
  const client = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const enter = async (value: string) => {
    const input = host.querySelector("input");
    await act(() => {
      Object.getOwnPropertyDescriptor(
        dom.HTMLInputElement.prototype,
        "value"
      )?.set?.call(input, value);
      input?.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await act(async () => {
      host
        .querySelector("form")
        ?.dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true })
        );
      await Bun.sleep(10);
    });
    await act(async () => {
      await Bun.sleep(20);
    });
  };
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(
      (item) => item.textContent === label
    );
    expect(button?.disabled).toBe(false);
    await act(async () => {
      button?.click();
      await Bun.sleep(10);
    });
  };
  try {
    await act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <BlueskyCollections />
        </QueryClientProvider>
      );
    });
    await enter(feed);
    expect(reads.some((path) => path.includes(encodeURIComponent(feed)))).toBe(
      true
    );
    expect(saves).toHaveLength(0);
    expect(host.textContent).toContain("Field notes");
    await click("Pin feed");
    expect(saves).toEqual([[feed]]);
    expect(host.querySelector("#collection-link")).toBeNull();
    await act(() => {
      host.querySelector<HTMLButtonElement>('[title="Unpin feed"]')?.click();
    });
    expect(saves).toEqual([[feed], []]);
    expect(host.querySelector("#collection-link")).not.toBeNull();
    await enter(pack);
    expect(host.textContent).toContain("2 of 2");
    await act(() => {
      host.querySelector<HTMLButtonElement>("[role=checkbox]")?.click();
    });
    expect(host.textContent).toContain("1 of 2");
    await click("Follow in ASM");
    expect(sent).toEqual([JSON.stringify({ uri: pack, actors: ["two"] })]);
  } finally {
    await act(() => root.unmount());
    host.remove();
    client.clear();
    globalThis.fetch = original;
  }
});
