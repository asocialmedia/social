import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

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
mock.module("../lib/external-interactions", () => ({ mutateExternal: mutate }));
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
const { useExternalInteractions, recordExternalResponse } =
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
    await render({ ...saved }, false);
    expect(actions.state).toBe(saved);
    const fresh = {
      ...initial,
      amplified: true,
      amplifications: 4,
      comments: 7,
    };
    await render(fresh, true);
    expect(controls).toEqual([fresh, fresh]);
    await act(() => recordExternalResponse(uri, "reader"));
    expect(actions.state.responses).toBe(1);
    await render(fresh, false);
    await render(fresh, true);
    expect(controls[1]?.responses).toBe(1);
    await render({ ...fresh, responses: 5 }, true);
    expect(controls[1]?.responses).toBe(5);
    expect(mutate).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});
