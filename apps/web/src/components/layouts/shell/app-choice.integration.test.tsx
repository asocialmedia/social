import { expect, test } from "bun:test";

import { Window } from "happy-dom";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act } from "react";
import { createRoot } from "react-dom/client";

test("Continue in app keeps a live anchor through the tap and dismisses after leaving the browser", async () => {
  const dom = new Window({ url: "https://asocialmedia.cc/posts/123" });
  const installedApps = Promise.resolve([
    { platform: "play", id: "cc.asocialmedia.mobile" },
  ]);
  Object.assign(dom.navigator, {
    getInstalledRelatedApps: () => installedApps,
  });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    sessionStorage: dom.sessionStorage,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    Element: dom.Element,
    CustomEvent: dom.CustomEvent,
    Node: dom.Node,
    NodeFilter: dom.NodeFilter,
    MutationObserver: dom.MutationObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    const { AppChoice } = await import("./app-choice");
    await act(async () => {
      root.render(
        <PathnameContext.Provider value="/posts/123">
          <AppChoice />
        </PathnameContext.Provider>
      );
      await installedApps;
    });
    const link = document.querySelector<HTMLAnchorElement>('[role="dialog"] a');
    if (!link) {
      throw new Error("Expected the installed release app to be offered");
    }
    dom.history.replaceState(null, "", "?comment=reply&token=private");
    let prevented = true;
    document.addEventListener(
      "click",
      (event) => {
        prevented = event.defaultPrevented;
        event.preventDefault();
      },
      { once: true }
    );
    await act(() => link.click());
    expect(prevented).toBe(false);
    expect(link.isConnected).toBe(true);
    expect(link.href).toStartWith(
      "intent:///posts/123?comment=reply#Intent;scheme=asocialmedia;"
    );
    expect(link.href).not.toContain("private");
    expect(sessionStorage.length).toBe(0);
    Object.defineProperty(document, "hidden", { value: true });
    await act(() => {
      dom.document.dispatchEvent(new dom.Event("visibilitychange"));
    });
    expect(sessionStorage.getItem("asm-app-choice-dismissed")).toBe("1");
    expect(link.isConnected).toBe(false);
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
