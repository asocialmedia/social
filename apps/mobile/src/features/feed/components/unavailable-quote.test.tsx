import { afterAll, expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";
import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { externalPostView } from "../lib/external-post-view";

const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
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

const post: ExternalPost = {
  author: {
    displayName: "Alice",
    handle: "alice.bsky.social",
    id: "did:plc:alice",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/did:plc:alice",
  },
  createdAt: "2026-10-16T10:00:00.000Z",
  id: "at://did:plc:alice/app.bsky.feed.post/example",
  indexedAt: "2026-10-16T10:00:01.000Z",
  labels: [],
  languages: [],
  media: [],
  revision: "revision",
  segments: [{ text: "Hello" }],
  source: "bluesky",
  text: "Hello",
  upstreamCounts: { likes: 2, quotes: 0, replies: 1, reposts: 0 },
  url: "https://bsky.app/profile/did:plc:alice/post/example",
};

const excluded = new Set<string>();
const read = mock(
  (
    _uri: string,
    _signal: AbortSignal
  ): Promise<{ post: ExternalPost | null }> => Promise.resolve({ post: null })
);
mock.module("../lib/external-interactions", () => ({
  readExternalDetail: read,
}));
mock.module("../state/feed-source-store", () => ({
  useExternalExclusions: () => excluded,
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: null }),
}));
mock.module("./bluesky-warning", () => ({
  BlueskyWarning: ({ children }: { children: ReactNode }) => (
    <section>{children}</section>
  ),
}));
mock.module("./post-embeds", () => ({
  ResponseParentRow: ({ externalSource }: { externalSource: ExternalPost }) => (
    <div>{externalSource.text}</div>
  ),
}));
mock.module("./bluesky-unavailable", () => ({
  BlueskyUnavailable: ({
    message,
    retrying,
    onRetry,
  }: {
    message: string;
    retrying: boolean;
    onRetry: () => void;
  }) => (
    <button type="button" disabled={retrying} onClick={onRetry}>
      {message}
    </button>
  ),
}));
const { UnavailableQuote } = await import("./unavailable-quote");

test("retry reads only on demand, guards duplicate taps and recovers a permitted quote inline", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const source = { ...post, unavailableQuote: true };
  const recovered = {
    ...post,
    quote: { ...post, id: `${post.id}2`, text: "Recovered quote" },
  };
  const pending = Promise.withResolvers<{ post: ExternalPost | null }>();
  read.mockImplementationOnce(() => pending.promise);
  await act(() =>
    root.render(
      <UnavailableQuote post={externalPostView(source)} source={source} />
    )
  );
  expect(read).not.toHaveBeenCalled();
  const button = container.querySelector("button");
  await act(() => {
    button?.click();
    button?.click();
  });
  expect(button?.disabled).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]?.[0]).toBe(source.id);
  await act(async () => {
    pending.resolve({ post: null });
    await pending.promise;
  });
  expect(button?.textContent).toContain("still unavailable");
  read.mockRejectedValueOnce(new Error("offline"));
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
  expect(button?.textContent).toContain("Couldn’t reach");
  read.mockResolvedValueOnce({ post: recovered });
  excluded.add(`post:${recovered.quote.id}`);
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
  expect(container.textContent).not.toContain("Recovered quote");
  excluded.clear();
  read.mockResolvedValueOnce({ post: recovered });
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
  expect(container.querySelector("section")?.textContent).toBe(
    "Recovered quote"
  );
  expect(container.querySelector("button")).toBeNull();
  await act(() => root.unmount());
});
