import { afterEach, beforeEach, mock, expect, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

let dom: Window;
let viewer: string | null = "viewer";
let root: Root;
const originalGlobals = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  viewer = "viewer";
  dom = new Window({ url: "http://localhost:3000" });
  for (const [key, value] of Object.entries({
    HTMLElement: dom.HTMLElement,
    CustomEvent: dom.CustomEvent,
    Element: dom.Element,
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    MutationObserver: dom.MutationObserver,
    Node: dom.Node,
    NodeFilter: dom.NodeFilter,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
    document: dom.document,
    window: dom,
  })) {
    originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    });
  }
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await act(() => root.unmount());
  await dom.happyDOM.close();
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
  originalGlobals.clear();
});
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({
    user: viewer
      ? { id: viewer, role: viewer === "staff" ? "admin" : "user" }
      : null,
  }),
}));
mock.module("@/hooks/auth/use-require-auth", () => ({
  useRequireAuth: () => ({}),
}));
mock.module("@/hooks/users/use-user-data-query", () => ({
  useUserDataQuery: (data: unknown) => ({ data }),
}));
mock.module("@/components/layouts/user/edit-profile-button", () => ({
  default: () => null,
}));
mock.module("@/components/layouts/user/user-avatar", () => ({
  default: () => <span>Avatar</span>,
}));
mock.module("@/components/layouts/user/user-badge", () => ({
  default: () => null,
}));
mock.module("@/components/layouts/user/follow-button", () => ({
  default: () => <button type="button">Following</button>,
}));
mock.module("@/components/protocols/external-follow-button", () => ({
  ExternalFollowButton: () => <button type="button">Follow</button>,
}));
mock.module("@/components/posts/content/post-linked-content", () => ({
  default: () => null,
}));
mock.module("@/components/safety-dialog", () => ({
  SafetyDialog: ({
    block,
    target,
  }: {
    block: boolean;
    target: { kind: string; platformBan?: boolean };
  }) => (
    <span>
      {target.platformBan ? "ban" : null}
      {!target.platformBan && (block ? "block" : "report")}-{target.kind}
    </span>
  ),
}));
mock.module("next/link", () => ({
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));
async function renderProfile(external: boolean, own = false) {
  const { default: ProfileHeader } = await import("./profile-header");
  const props = {
    userData: {
      id: "author",
      username: "sam",
      displayName: "Sam",
      createdAt: new Date(),
      aura: 1,
      _count: { followers: 1, following: 2 },
    },
    isOwnProfile: own,
    external: external
      ? {
          id: "did:plc:sam",
          url: "https://bsky.app/profile/sam",
          upstreamCounts: {},
        }
      : undefined,
  } as React.ComponentProps<typeof ProfileHeader>;
  await act(() => root.render(<ProfileHeader {...props} />));
  return dom.document.querySelector(
    'button[aria-label="More options for @sam"]'
  );
}
function testAccountOptions(external: boolean) {
  test(`account options open the correct contact and safety actions for ${external ? "Bluesky" : "ASM"}`, async () => {
    const trigger = await renderProfile(external);
    expect(trigger?.nextElementSibling?.textContent).toContain(
      external ? "Visit on Bluesky" : "Message"
    );
    expect(dom.document.body.textContent).not.toContain("Report account");
    await act(() => trigger?.click());
    const dialog = dom.document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(
      external ? "Bluesky" : "Asocialmedia"
    );
    expect(dialog?.textContent).toContain("Avatar");
    expect(dialog?.textContent).toContain(external ? "Follow" : "Following");
    expect(dialog?.textContent).not.toContain("Ban from platform");
    expect(dialog?.textContent).toContain("Report account");
    expect(dialog?.textContent).toContain("Block account");
    const action = [...(dialog?.querySelectorAll("button") ?? [])].find(
      (button) =>
        button.textContent?.includes(
          external ? "Block account" : "Report account"
        )
    );
    await act(() => action?.click());
    expect(dom.document.body.textContent).toContain(
      external ? "block-did" : "report-account"
    );
  });
}
testAccountOptions(true);
testAccountOptions(false);
test("guests and owners have no account safety trigger", async () => {
  viewer = null;
  expect(await renderProfile(false)).toBeNull();
  viewer = "author";
  expect(await renderProfile(false, true)).toBeNull();
});

test.each([true, false])(
  "admin sees platform ban only on ASM profiles (external=%s)",
  async (external) => {
    viewer = "staff";
    const trigger = await renderProfile(external);
    await act(() => trigger?.click());
    const action = [...dom.document.querySelectorAll("button")].find((button) =>
      button.textContent.includes("Ban from platform")
    );
    expect(Boolean(action)).toBe(!external);
    if (action) {
      await act(() => action.click());
      expect(dom.document.body.textContent).toContain("ban-account");
    }
  }
);
