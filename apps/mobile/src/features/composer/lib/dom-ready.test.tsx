import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useEffect, useImperativeHandle } from "react";
import type { Ref } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  __DEV__: false,
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });
}
const platform = process.env.EXPO_OS;
afterAll(async () => {
  mock.restore();
  if (platform === undefined) {
    delete process.env.EXPO_OS;
  } else {
    process.env.EXPO_OS = platform;
  }
  await dom.happyDOM.close();
  for (const [key, value] of originals) {
    if (value) {
      Object.defineProperty(globalThis, key, value);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

const scripts: string[] = [];
interface ReadyEvent {
  nativeEvent: { data: string };
}
let notify: (event: ReadyEvent) => void;
function WebView({
  ref,
  onMessage,
}: {
  ref: Ref<{ injectJavaScript: (source: string) => void }>;
  onMessage: (event: ReadyEvent) => void;
}) {
  useEffect(() => {
    notify = onMessage;
  }, [onMessage]);
  useImperativeHandle(ref, () => ({
    injectJavaScript: (source: string) => {
      scripts.push(source);
    },
  }));
  return null;
}
mock.module("react-native", () => ({ AppState: {} }));
mock.module("@expo/dom-webview", () => ({ WebView }));
mock.module("react-native-webview", () => ({ WebView }));
const { default: Wrapper } = await import("expo/build/dom/webview-wrapper");

test("Android feed editor waits for DOM readiness across sign-in and keeps receiving drafts", async () => {
  process.env.EXPO_OS = "android";
  scripts.length = 0;
  const root = createRoot(document.createElement("div"));
  const render = (text: string) =>
    act(() =>
      root.render(
        <Wrapper
          filePath="editor"
          dom={{ overrideUri: "https://fixture.invalid" }}
          value={text}
        />
      )
    );
  const ready = {
    nativeEvent: { data: JSON.stringify({ type: "$$dom_ready", data: null }) },
  };
  try {
    await render("guest");
    await render("signed-in");
    expect(scripts).toHaveLength(0);
    notify(ready);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain("signed-in");
    await render("typing");
    expect(scripts.at(-1)).toContain("typing");
    notify(ready);
    expect(scripts).toHaveLength(3);
    expect(scripts.at(-1)).toContain("typing");
  } finally {
    await act(() => root.unmount());
  }
});

test("iOS keeps its existing immediate prop update", async () => {
  process.env.EXPO_OS = "ios";
  scripts.length = 0;
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(
        <Wrapper
          filePath="editor"
          dom={{ overrideUri: "https://fixture.invalid" }}
          value="existing"
        />
      )
    );
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain("existing");
  } finally {
    await act(() => root.unmount());
  }
});
