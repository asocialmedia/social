import { afterAll, expect, mock, spyOn, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";

import type { CommunityMembership } from "./use-community-membership";

mock.module("expo-router", () => ({ useRouter: () => ({}) }));
mock.module("@/components/feedback/toast", () => ({ toast: () => {} }));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => Promise.resolve("test") },
}));
mock.module("@/features/auth/state/install", () => ({
  useInstall: () => ({
    runWithInstallToken: (work: () => Promise<unknown>) => work(),
  }),
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
const { useProtocolResource } =
  await import("@/features/network/state/use-protocol-resource");
const readJoined = mock(() => Promise.resolve([]));
const { useCommunityMembership } = await import("./use-community-membership");
const dom = new Window();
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
let controls: CommunityMembership;
function Probe() {
  useProtocolResource("community-directory:joined:test", readJoined);
  const state = useCommunityMembership({
    isLoggedIn: true,
    slug: "test",
    initialMembership: null,
  });
  useEffect(() => {
    controls = state;
  }, [state]);
  return null;
}
const joined = {
  membership: { role: "PARTICIPANT", status: "ACTIVE" },
  subscribed: true,
  canModerate: false,
};
function checkJoin(success: boolean) {
  test(`late membership read after a ${success ? "successful" : "failed"} join preserves notification preferences`, async () => {
    readJoined.mockClear();
    const first = Promise.withResolvers<Response>();
    let reads = 0;
    const request = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
          if (init?.method === "POST") {
            return Promise.resolve(
              Response.json(success ? joined : { error: "failed" }, {
                status: success ? 201 : 409,
              })
            );
          }
          reads += 1;
          return reads === 1
            ? first.promise
            : Promise.resolve(Response.json({ ...joined, membership: null }));
        },
        { preconnect: fetch.preconnect }
      )
    );
    const root = createRoot(document.createElement("div"));
    try {
      await act(() => root.render(<Probe />));
      await act(async () => {
        await controls.toggle();
      });
      await act(async () => {
        first.resolve(
          Response.json({
            membership: null,
            subscribed: false,
            canModerate: false,
          })
        );
        await Bun.sleep(5);
      });
      expect(controls.subscribed).toBe(true);
      expect(controls.membership).toEqual(success ? joined.membership : null);
      expect(readJoined).toHaveBeenCalledTimes(success ? 2 : 1);
      expect(reads).toBe(success ? 1 : 2);
    } finally {
      await act(() => root.unmount());
      request.mockRestore();
    }
  });
}

checkJoin(true);
checkJoin(false);
