import { afterAll, expect, mock, spyOn, test } from "bun:test";

import { defaultNetworkPreferences } from "@asm/protocols/discovery";
import type { DiscoveryMode } from "@asm/protocols/discovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { SignJWT } from "jose";
import { act } from "react";

const preferences = defaultNetworkPreferences();
const page = { cursor: crypto.randomUUID(), items: [], partial: false };
const headReads: {
  mode: DiscoveryMode;
  profile?: string;
  refresh?: boolean;
}[] = [];
const probeNow = mock(() => Promise.resolve());
const badgeToken = (expires: string) =>
  new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(expires)
    .sign(new Uint8Array(32));
const arrival = {
  id: "fresh",
  networkRecommendationToken: await badgeToken("7d"),
  author: { labels: [] },
  labels: [],
  text: "New post",
  media: [],
  languages: [],
};
const arrivals: (typeof arrival)[] = [];
let probe:
  | {
      fetchHead: (signal: AbortSignal, expired: boolean) => Promise<unknown>;
      eventSource: string;
      eventMode?: DiscoveryMode;
    }
  | undefined;
const actual = await import("@asm/protocols/discovery");
mock.module("@asm/protocols/discovery", () => ({
  ...actual,
  readDiscoveryPage: (options: (typeof headReads)[number]) => {
    headReads.push(options);
    return Promise.resolve(page);
  },
  readDiscoveryWindow: () => Promise.resolve(page),
}));
mock.module("@/hooks/feed/use-discovery-locale", () => ({
  useDiscoveryLocale: () => ({ locale: "en", ready: true }),
}));
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings: () => ({
    ready: true,
    scope: "fixture",
    settings: { preferences },
  }),
}));
mock.module("@/hooks/feed/use-feed-events", () => ({ useFeedEvents() {} }));
mock.module("@/hooks/feed/use-feed-exposures", () => ({
  useFeedExposures: () => new Set<string>(),
}));
mock.module("@/hooks/feed/use-new-content-probe", () => ({
  useNewContentProbe: (options: NonNullable<typeof probe>) => {
    probe = options;
    return {
      clearNewItems() {},
      newItems: arrivals,
      probeNow,
    };
  },
}));
mock.module("@/store/feed-source-store", () => ({
  useExternalExclusions: () => new Set<string>(),
}));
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
const { createRoot } = await import("react-dom/client");
const { useBlueskyFeed } = await import("./use-bluesky-feed");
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
function Feed({
  mode,
  following,
}: {
  mode: DiscoveryMode;
  following: boolean;
}) {
  const feed = useBlueskyFeed(mode, true, "reader", "all", following);
  return (
    <button type="button" onClick={() => feed.showNewItems()}>
      Reveal
    </button>
  );
}
test.each([
  { expected: "latest", following: false, mode: "latest" as const },
  { expected: "latest", following: false, mode: "personalized" as const },
  { expected: "trending", following: false, mode: "trending" as const },
  { expected: "personalized", following: true, mode: "personalized" as const },
])(
  "new-content probes use $expected for $mode with following=$following",
  async ({ mode, following, expected }) => {
    const client = new QueryClient();
    const host = dom.document.createElement("div");
    const root = createRoot(host as unknown as HTMLElement);
    try {
      await act(() =>
        root.render(
          <QueryClientProvider client={client}>
            <Feed mode={mode} following={following} />
          </QueryClientProvider>
        )
      );
      if (!probe) {
        throw new Error("Expected a head probe");
      }
      if (mode === "latest") {
        expect(probe).toHaveProperty("order", "ranked");
      }
      expect(probe.eventSource).toBe(
        following ? "bluesky-following" : "bluesky"
      );
      expect(probe.eventMode).toBe(following ? undefined : mode);
      expect(probe).not.toHaveProperty("intervalMs");
      const { signal } = new AbortController();
      await probe.fetchHead(signal, false);
      expect(headReads.at(-1)).toMatchObject({
        mode: expected,
        profile: "default",
        refresh: true,
      });
      await probe.fetchHead(signal, true);
      expect(headReads.at(-1)).toMatchObject({ mode, refresh: true });
    } finally {
      await act(() => root.unmount());
      client.clear();
    }
  }
);

test("only newly installed personalized badge items are acknowledged", async () => {
  const client = new QueryClient();
  const host = dom.document.createElement("div");
  const root = createRoot(host as unknown as HTMLElement);
  const request = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ accepted: 1 })
  );
  probeNow.mockClear();
  arrivals.push(arrival, {
    ...arrival,
    id: "expired",
    networkRecommendationToken: await badgeToken("-1h"),
  });
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <Feed mode="personalized" following={false} />
        </QueryClientProvider>
      )
    );
    expect(request).not.toHaveBeenCalled();
    await act(() => {
      host.querySelector("button")?.click();
    });
    expect(probeNow).toHaveBeenCalledTimes(1);
    arrivals.pop();
    await act(() => host.querySelector("button")?.click());
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "/api/network/events",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          events: [
            {
              eventType: "FEED_DELIVERED",
              networkToken: arrival.networkRecommendationToken,
            },
          ],
        }),
      })
    );
  } finally {
    request.mockRestore();
    arrivals.length = 0;
    await act(() => root.unmount());
    client.clear();
  }
});
