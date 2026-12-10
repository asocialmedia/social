import { expect, spyOn, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

import { trendingFeedQueryKey } from "@/lib/recommendations/trending-query";

import TrendingTopics from "./trending-topics";

test("ASM rows render while the independent Bluesky request is pending", () => {
  const client = new QueryClient();
  client.setQueryData([...trendingFeedQueryKey(), "asm"], {
    items: [{ count: 5, hashtag: "#asm", type: "hashtag" }],
    topAura: [],
    unavailable: [],
  });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <TrendingTopics />
    </QueryClientProvider>
  );
  expect(html).toContain("#asm");
  expect(html).not.toContain("temporarily unavailable");
  client.clear();
});

test("an empty partial refresh keeps trending retryable until a source recovers", async () => {
  const dom = new Window({ url: "http://localhost:3000" });
  const globals = {
    IS_REACT_ACT_ENVIRONMENT: true,
    document: dom.document,
    window: dom,
  };
  const originals = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  let recovered = false;
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation((url) => {
    const request = String(url);
    if (!request.includes("refresh=1")) {
      return new Response(null, { status: 503 });
    }
    const isNative = request.includes("part=asm");
    return Response.json({
      items:
        isNative && recovered
          ? [{ count: 3, hashtag: "#recovered", type: "hashtag" }]
          : [],
      topAura: [],
      unavailable:
        isNative && recovered ? [] : [isNative ? "hashtags" : "bluesky"],
    });
  });
  const client = new QueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  const retryButton = () =>
    [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Retry")
    );
  try {
    await Promise.allSettled(
      ["asm", "bluesky"].map((part) =>
        client.fetchQuery({
          queryFn: () => {
            throw new Error("Unavailable");
          },
          queryKey: [...trendingFeedQueryKey(), part],
          retry: false,
        })
      )
    );
    client.setDefaultOptions({ queries: { retryOnMount: false } });
    await act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <TrendingTopics />
        </QueryClientProvider>
      )
    );
    expect(retryButton()).toBeDefined();
    await act(() => {
      retryButton()?.click();
    });
    await act(async () => {
      await Bun.sleep(5);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(retryButton()?.disabled).toBe(false);

    recovered = true;
    await act(() => {
      retryButton()?.click();
    });
    await act(async () => {
      await Bun.sleep(5);
    });
    expect(container.textContent).toContain("#recovered");
    expect(retryButton()).toBeUndefined();
  } finally {
    await act(() => root.unmount());
    client.clear();
    fetchMock.mockRestore();
    await dom.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});
