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

const loaded = {
  hasPassword: true,
  hasAuthenticatorApp: true,
  linkedProviders: ["github"],
};
const read = mock((): Promise<typeof loaded | null> => Promise.resolve(null));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => Promise.resolve("") },
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://app.test",
}));
mock.module("./security-api", () => ({ fetchSecurityState: read }));
const { useSecurityFacts } = await import("./use-security-facts");

test("failed initial reads can retry, preserve known facts and ignore stale viewer responses", async () => {
  const root = createRoot(document.createElement("div"));
  let state!: ReturnType<typeof useSecurityFacts>;
  function Probe({ owner }: { owner: string }) {
    state = useSecurityFacts(owner);
    return null;
  }
  const render = (owner: string) =>
    act(() => root.render(<Probe owner={owner} />));
  try {
    await render("a");
    expect(state.failed).toBe(true);
    const retry = Promise.withResolvers<typeof loaded>();
    read.mockImplementationOnce(() => retry.promise);
    await act(() => state.reload());
    expect(state.failed).toBe(false);
    expect(state.data).toBeNull();
    await act(() => retry.resolve(loaded));
    expect(state.data).toEqual(loaded);
    read.mockRejectedValueOnce(new Error("offline"));
    await act(() => state.reload());
    expect(state.data).toEqual(loaded);
    expect(state.failed).toBe(false);
    const delayed = Promise.withResolvers<typeof loaded>();
    read.mockImplementationOnce(() => delayed.promise);
    await render("b");
    expect(state.data).toBeNull();
    await render("c");
    await act(() => delayed.resolve(loaded));
    expect(state.failed).toBe(true);
    expect(state.data).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
