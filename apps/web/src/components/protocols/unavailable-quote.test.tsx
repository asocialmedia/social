import { expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const source: ExternalPost = {
  author: {
    displayName: "Author",
    handle: "author.test",
    id: "did:plc:author",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/author.test",
  },
  createdAt: "2026-10-18T00:00:00Z",
  indexedAt: "2026-10-18T00:00:00Z",
  id: "at://did:plc:author/app.bsky.feed.post/example",
  labels: [],
  languages: [],
  media: [],
  revision: "revision",
  segments: [],
  source: "bluesky",
  text: "Containing post",
  unavailableQuote: true,
  upstreamCounts: { likes: 12, quotes: 0, replies: 0, reposts: 0 },
  url: "https://bsky.app/profile/author.test/post/example",
};
const quote = {
  ...source,
  id: `${source.id}2`,
  text: "Recovered quote",
  unavailableQuote: false,
};
const recovered = { ...source, quote, unavailableQuote: false };
const excluded = new Set<string>();
const read = mock((_url: string): Promise<unknown> =>
  Promise.resolve({ post: recovered })
);

mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: { id: "viewer" } }),
}));
mock.module("@/store/feed-source-store", () => ({
  useExternalExclusions: () => excluded,
}));
mock.module("@/lib/protocols/read-resource", () => ({
  readProtocolResource: read,
}));
mock.module("./external-response-parent", () => ({
  ExternalResponseParent: () => null,
  ExternalResponseParentRow: ({ post }: { post: ExternalPost }) => (
    <div>{post.text}</div>
  ),
}));
const { UnavailableQuote } = await import("./unavailable-quote");

test("Retry reads the containing post only on demand and respects excluded, mismatched and missing results", async () => {
  const dom = new Window({ url: "http://localhost" });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom,
    document: dom.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  const container = document.createElement("main");
  const root = createRoot(container);
  const client = new QueryClient();
  const navigate = mock();
  document.body.append(container);
  document.body.addEventListener("click", navigate);
  const retry = async () => {
    const button = container.querySelector("button");
    if (!button) {
      throw new Error("Expected Retry");
    }
    await act(async () => {
      button.click();
      await Bun.sleep(15);
    });
  };
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <UnavailableQuote post={source} />
        </QueryClientProvider>
      )
    );
    expect(read).not.toHaveBeenCalled();
    expect(container.textContent).toContain("private or removed");
    read.mockResolvedValueOnce({ post: null });
    await retry();
    const url = new URL(read.mock.calls[0]?.[0] ?? "", "http://localhost");
    expect(url.pathname).toBe("/api/protocols/bluesky/interactions");
    expect(url.searchParams.get("uri")).toBe(source.id);
    expect(url.searchParams.get("kind")).toBe("post");
    expect(container.textContent).toContain("still unavailable");
    read.mockRejectedValueOnce(new Error("Offline"));
    await retry();
    expect(container.textContent).toContain("Couldn’t reach");
    read.mockResolvedValueOnce({ post: { ...recovered, id: quote.id } });
    await retry();
    expect(container.textContent).toContain("still unavailable");
    excluded.add(`author:${quote.author.id}`);
    await retry();
    expect(container.textContent).not.toContain(quote.text);
    excluded.clear();
    await retry();
    expect(container.textContent).toBe(quote.text);
    expect(navigate).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    client.clear();
    await dom.happyDOM.close();
    for (const [name, descriptor] of originals) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, name);
      }
    }
  }
});
