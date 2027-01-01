import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import {
  beginExternalRead,
  nextActionOrder,
} from "@/features/feed/lib/external-action-order";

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
  mock.restore();
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

const initial = {
  amplified: false,
  amplifications: 0,
  bookmarked: false,
  comments: 0,
  responses: 0,
};
const saved = { ...initial, bookmarked: true };
const mutate = mock(() => saved);
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => "fixture" },
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
const { readExternalDetail } = await import("../lib/external-interactions");
mock.module("../lib/external-interactions", () => ({
  mutateExternal: mutate,
  readExternalDetail,
}));
mock.module("expo-router", () => ({ useRouter: () => ({}) }));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: "reader" } }),
}));
mock.module("@/components/feedback/toast", () => ({ toast: mock() }));
mock.module("@/features/bookmarks/lib/bookmark-changes", () => ({
  bookmarkChanged: mock(),
}));
mock.module("@/features/network/state/use-protocol-resource", () => ({
  invalidateProtocolResources: mock(),
}));
const { useExternalInteractions, recordExternalResponse, applyMastodonStates } =
  await import("./use-external-interactions");
test("fresh payloads reconcile shared controls once without replaying recycled cards", async () => {
  const uri = "at://did:plc:fixture/app.bsky.feed.post/one";
  const root = createRoot(document.createElement("div"));
  let actions!: ReturnType<typeof useExternalInteractions>;
  const controls: (typeof actions.state)[] = [];
  function Control({ asm, slot }: { asm: typeof initial; slot: number }) {
    const result = useExternalInteractions({ id: uri, asm });
    if (slot === 0) {
      actions = result;
    }
    controls[slot] = result.state;
    return null;
  }
  const render = (asm: typeof initial, second: boolean) =>
    act(() =>
      root.render(
        <>
          <Control asm={asm} slot={0} />
          {second && <Control asm={initial} slot={1} />}
        </>
      )
    );
  try {
    await render(initial, true);
    await act(async () => {
      await actions.mutate({ action: "bookmark", active: true, uri });
    });
    expect(controls[1]?.bookmarked).toBe(true);
    // An unversioned cache snapshot cannot displace confirmed actions.
    await render({ ...initial }, false);
    expect(actions.state).toBe(saved);
    const same = { ...saved };
    beginExternalRead()({ asm: same });
    await render(same, false);
    expect(actions.state).toBe(saved);
    const fresh = {
      ...initial,
      amplified: true,
      amplifications: 4,
      comments: 7,
    };
    beginExternalRead()({ asm: fresh });
    await render(fresh, true);
    expect(controls).toEqual([fresh, fresh]);
    await act(() => recordExternalResponse(uri, "reader"));
    expect(actions.state.responses).toBe(1);
    await render(fresh, false);
    await render(fresh, true);
    expect(controls[1]?.responses).toBe(1);
    const changed = { ...fresh, responses: 5 };
    beginExternalRead()({ asm: changed });
    await render(changed, true);
    expect(controls[1]?.responses).toBe(5);
    expect(mutate).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});

function detail(id: string) {
  return {
    author: {
      displayName: "Example",
      handle: "example.test",
      id: "did:web:example.test",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/example.test",
    },
    createdAt: "2026-10-17T10:00:00.000Z",
    id: `at://did:web:example.test/app.bsky.feed.post/${id}`,
    indexedAt: "2026-10-17T10:00:01.000Z",
    labels: [],
    languages: [],
    media: [],
    revision: "cid",
    segments: [{ text: id }],
    source: "bluesky",
    text: id,
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: `https://bsky.app/profile/example.test/post/${id}`,
  };
}

test.each(["bookmark", "amplify"] as const)(
  "late detail cannot undo a confirmed %s or invert the next tap",
  async (action) => {
    const post = detail(action);
    const uri = post.id;
    const field = action === "bookmark" ? "bookmarked" : "amplified";
    const cached = { ...initial };
    const confirmed = {
      ...initial,
      [field]: true,
      amplifications: action === "amplify" ? 1 : 0,
    };
    const root = createRoot(document.createElement("div"));
    let actions!: ReturnType<typeof useExternalInteractions>;
    type Payload = NonNullable<
      Awaited<ReturnType<typeof readExternalDetail>>["post"]
    >["asm"];
    function Control({ asm }: { asm: Payload }) {
      actions = useExternalInteractions({ id: uri, asm });
      return null;
    }
    const postWithState = { ...post, asm: cached };
    const render = (asm: Payload) =>
      act(() => root.render(<Control asm={asm} />));
    const fetchBefore = globalThis.fetch;
    const pending = Promise.withResolvers<Response>();
    const request = mock(() => pending.promise);
    globalThis.fetch = Object.assign(request, {
      preconnect: fetchBefore.preconnect,
    });
    try {
      await render(cached);
      const earlier = readExternalDetail(uri);
      await Promise.resolve();
      expect(request).toHaveBeenCalledTimes(1);
      mutate.mockReturnValueOnce(confirmed);
      await act(async () => {
        await actions.mutate({ action, active: true, uri });
      });
      expect(actions.state[field]).toBe(true);
      pending.resolve(Response.json({ post: postWithState }));
      const stale = await earlier;
      expect(stale.post?.asm).toEqual(cached);
      await render(stale.post?.asm);
      expect(actions.state[field]).toBe(true);
      expect(actions.state.amplifications).toBe(confirmed.amplifications);
      // The next tap must remove the confirmed action, even after a late read.
      mutate.mockReturnValueOnce(cached);
      await act(async () => {
        await actions.mutate({ action, active: !actions.state[field], uri });
      });
      expect(mutate).toHaveBeenLastCalledWith({ action, active: false, uri });
      expect(actions.state[field]).toBe(false);
      request.mockImplementationOnce(() =>
        Promise.resolve(Response.json({ post: { ...post, asm: confirmed } }))
      );
      const fresh = await readExternalDetail(uri);
      await render(fresh.post?.asm);
      expect(actions.state[field]).toBe(true);
    } finally {
      globalThis.fetch = fetchBefore;
      await act(() => root.unmount());
    }
  }
);

test("an in-flight Mastodon batch skips only the post changed since the read began", async () => {
  const first = "https://mastodon.social/users/fixture/statuses/42";
  const second = "https://mastodon.social/users/fixture/statuses/43";
  const root = createRoot(document.createElement("div"));
  let actions!: ReturnType<typeof useExternalInteractions>;
  let sibling!: ReturnType<typeof useExternalInteractions>;
  function Controls() {
    actions = useExternalInteractions({ id: first, asm: initial });
    sibling = useExternalInteractions({ id: second, asm: initial });
    return null;
  }
  const apply = (order: number) =>
    act(() => {
      const valid = applyMastodonStates(
        "reader",
        [first, second],
        {
          viewer: "reader",
          states: { [first]: initial, [second]: saved },
        },
        order
      );
      expect(valid).toBe(true);
    });
  try {
    await act(() => root.render(<Controls />));
    const earlier = nextActionOrder();
    await act(async () => {
      await actions.mutate({ action: "bookmark", active: true, uri: first });
    });
    await apply(earlier);
    expect(actions.state.bookmarked).toBe(true);
    expect(sibling.state.bookmarked).toBe(true);
    await apply(nextActionOrder());
    expect(actions.state.bookmarked).toBe(false);
  } finally {
    await act(() => root.unmount());
  }
});
