import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { PropsWithChildren } from "react";
import { createRoot } from "react-dom/client";

const push = mock();
const compose = mock();
const vibrate = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("next/link", () => ({
  default: ({
    href,
    onNavigate,
  }: {
    href: string;
    onNavigate: (event: object) => void;
  }) => (
    <button
      type="button"
      aria-label={href}
      data-tab={href}
      onClick={() => onNavigate({})}
    />
  ),
}));
mock.module("motion/react", () => ({
  motion: { div: ({ children }: PropsWithChildren) => <div>{children}</div> },
  useReducedMotion: () => false,
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: { id: "viewer" } }),
}));
mock.module("@tanstack/react-query", () => ({ useQueryClient: () => null }));
mock.module("@/hooks/auth/use-require-auth", () => ({
  useRequireAuth: () => ({ goToLogin: mock() }),
}));
mock.module("@/hooks/use-open-composer", () => ({
  useOpenComposer: () => compose,
}));
mock.module("@/hooks/use-hide-on-scroll", () => ({
  useHideOnPageScroll: () => false,
}));
mock.module("@/components/world/world-intent", () => ({
  warmWorldOnIntent: mock(),
}));
mock.module("@/components/layouts/feedback/link-status-hint", () => ({
  LinkStatusHint: () => null,
}));
mock.module("@/lib/messages/use-unread-messages", () => ({
  useUnreadMessageCount: () => 0,
}));

const { default: MobileBottomNav } = await import("./mobile-bottom-nav");

test("mobile dock separates a tap, a canceled touch, and a camera hold followed by release", async () => {
  const dom = new Window();
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: { vibrate },
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<MobileBottomNav />));
    const button = host.querySelector('button[aria-label="Create Post"]');
    if (!button) {
      throw new Error("Missing create button");
    }
    const pointer = (type: string) =>
      button.dispatchEvent(
        new window.PointerEvent(type, {
          isPrimary: true,
          bubbles: true,
          button: 0,
          pointerType: "touch",
          detail: 1,
        })
      );
    pointer("pointerdown");
    pointer("pointerup");
    pointer("click");
    expect(compose).toHaveBeenCalledTimes(1);
    pointer("pointerdown");
    pointer("pointercancel");
    await dom.happyDOM.waitUntilComplete();
    expect(push).not.toHaveBeenCalled();
    pointer("pointerdown");
    await dom.happyDOM.waitUntilComplete();
    pointer("pointerup");
    pointer("click");
    expect(push.mock.calls).toEqual([["/camera"]]);
    expect(compose).toHaveBeenCalledTimes(1);
    host
      .querySelector<HTMLButtonElement>('button[data-tab="/discover"]')
      ?.click();
    expect(vibrate.mock.calls).toEqual([[8], [20], [8]]);
  } finally {
    await act(() => root.unmount());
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
