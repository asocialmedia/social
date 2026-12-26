import { afterAll, expect, mock, test } from "bun:test";

import type { FeedChange } from "@asm/protocols/discovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window({ url: "http://localhost:3000" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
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
let signal: (change: FeedChange) => void = () => {};
mock.module("@/hooks/feed/use-feed-events", () => ({
  useFeedEvents: (_enabled: boolean, receive: typeof signal) => {
    signal = receive;
  },
}));
const old = { title: "First", url: "https://example.org/1", key: "a" };
const recent = { title: "Second", url: "https://example.org/2", key: "b" };
const next = { stories: [recent, old], nextCursor: "second" };
const get = mock(() => ({ json: () => Promise.resolve(next) }));
mock.module("@/lib/ky", () => ({ default: { get } }));
const { useWorldUpdates } = await import("./use-world-updates");

function Head({ profile }: { profile: string }) {
  const updates = useWorldUpdates(
    true,
    "viewer",
    ["world-home", profile],
    `profile=${profile}&home=1`
  );
  return (
    <button type="button" onClick={() => updates.accept()}>
      {updates.fresh.length}
    </button>
  );
}

test("burst updates wait for acceptance and are isolated to the active profile", async () => {
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host as unknown as HTMLElement);
  const client = new QueryClient();
  const key = ["world-home", "anime"];
  const original = {
    pageParams: [""],
    pages: [{ stories: [old], nextCursor: "initial" }],
  };
  client.setQueryData(key, original);
  function render(profile: string) {
    return act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <Head profile={profile} />
        </QueryClientProvider>
      );
      await Promise.resolve();
    });
  }
  try {
    await render("anime");
    signal({ source: "asm" });
    signal({ source: "bluesky" });
    signal({ source: "world" });
    signal({ source: "world" });
    await act(async () => {
      await Bun.sleep(3150);
    });
    expect(get).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("1");
    expect(client.getQueryData(key)).toEqual(original);
    await render("science");
    expect(host.textContent).toBe("0");
    await render("anime");
    await act(async () => {
      host.querySelector("button")?.click();
      await Promise.resolve();
    });
    expect(client.getQueryData(key)).toEqual({
      pages: [next],
      pageParams: [""],
    });
    expect(host.textContent).toBe("0");
  } finally {
    await act(() => root.unmount());
    host.remove();
    client.clear();
  }
});
