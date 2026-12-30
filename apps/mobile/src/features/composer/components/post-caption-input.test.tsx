import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { StartupPresentedContext } from "@/lib/lifecycle/startup-context";

let idle: (() => void) | undefined;
mock.module("@/lib/lifecycle/after-idle", () => ({
  runAfterIdle: (task: () => void) => {
    idle = task;
    return () => {
      idle = undefined;
    };
  },
}));
mock.module("react-native", () => ({
  Platform: { OS: "android" },
  View: "div",
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Pressable: ({
    children,
    onPress,
  }: {
    children: ReactNode;
    onPress: () => void;
  }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
  StyleSheet: { create: Object },
}));
let measured: ((height: number) => Promise<void>) | undefined;
mock.module("./inline-rich-input", () => ({
  default: ({
    value,
    autoFocus,
    onHeightChange,
  }: {
    value: string;
    autoFocus: boolean;
    onHeightChange: (height: number) => Promise<void>;
  }) => {
    measured = onHeightChange;
    return <input defaultValue={value} data-focus={String(autoFocus)} />;
  },
}));

const { PostCaptionInput } = await import("./post-caption-input");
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

const noop = () => Promise.resolve();
function field(presented: boolean, value = "", autoFocus = false) {
  return (
    <StartupPresentedContext.Provider value={presented}>
      <PostCaptionInput
        autoFocus={autoFocus}
        avatarBase=""
        color="black"
        dom={{}}
        isDark={false}
        label="Post text"
        mentions={[]}
        onChange={noop}
        onFocusChange={noop}
        onHeightChange={noop}
        onSelectionChange={noop}
        placeholder="New post"
        placeholderColor="gray"
        value={value}
      />
    </StartupPresentedContext.Provider>
  );
}

test("the empty Android editor waits for the first feed frame and an idle slot", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(field(false)));
    expect(host.textContent).toBe("New post");
    expect(host.querySelector("input")).toBeNull();
    expect(idle).toBeUndefined();
    await act(() => root.render(field(true)));
    await act(() => idle?.());
    expect(host.querySelector("input")?.dataset.focus).toBe("false");
    expect(host.querySelector("button")).toBeTruthy();
    await act(async () => {
      await measured?.(24);
    });
    expect(host.querySelector("button")).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});

test("an early press focuses the editor and cancels the idle mount", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(field(false)));
    await act(() => root.render(field(true)));
    await act(() => host.querySelector("button")?.click());
    expect(host.querySelector("input")?.dataset.focus).toBe("true");
    expect(idle).toBeUndefined();
  } finally {
    await act(() => root.unmount());
  }
});

test.each([
  { value: "Draft", autoFocus: false },
  { value: "", autoFocus: true },
])(
  "saved drafts and focused editors mount immediately (%o)",
  async ({ value, autoFocus }) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(() => root.render(field(false, value, autoFocus)));
      expect(host.querySelector("input")?.value).toBe(value);
      expect(host.querySelector("input")?.dataset.focus).toBe(
        String(autoFocus)
      );
      expect(host.querySelector("button")).toBeNull();
    } finally {
      await act(() => root.unmount());
    }
  }
);
