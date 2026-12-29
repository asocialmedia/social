import { afterEach, beforeEach, expect, test } from "bun:test";

import { Tabs } from "@asm/ui/shadui/tabs";
import { Window } from "happy-dom";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

import { MessageComposerInput } from "./message-composer-input";
import { MessageGifTab } from "./message-gif-tab";

let dom: Window;
let root: Root;
const originalGlobals = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  dom = new Window({ url: "http://localhost:3000" });
  for (const [key, value] of Object.entries({
    HTMLElement: dom.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: dom.ResizeObserver,
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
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

const inputRef = createRef<HTMLTextAreaElement>();

async function show(value = "") {
  await act(() => {
    root.render(
      <MessageComposerInput
        inputRef={inputRef}
        placeholder="Message a_very_long_username_that_must_never_wrap…"
        value={value}
        onChange={() => {}}
      />
    );
  });
}

test("empty input exposes an accessible hint and one truncating visual placeholder", async () => {
  await show();
  const textarea = dom.document.querySelector("textarea");
  const hint = dom.document.querySelector("span");
  expect(textarea?.getAttribute("aria-placeholder")).toContain(
    "a_very_long_username"
  );
  expect(textarea?.hasAttribute("placeholder")).toBe(false);
  expect(hint?.classList.contains("truncate")).toBe(true);
  expect(hint?.getAttribute("aria-hidden")).toBe("true");
  expect(textarea?.style.height).toBe("40px");
  expect(textarea?.style.overflowY).toBe("hidden");
});

test("typing hides the hint, preserves multiline content, and clearing restores it", async () => {
  await show();
  await show("hello\nsecond line");
  expect(dom.document.querySelector("span")).toBeNull();
  expect(inputRef.current?.value).toBe("hello\nsecond line");
  await show();
  expect(dom.document.querySelector("span")?.textContent).toContain("Message");
  expect(inputRef.current?.style.height).toBe("40px");
});

test("long drafts scroll at the height limit and shrink when cleared", async () => {
  await show();
  const textarea = inputRef.current;
  if (!textarea) {
    throw new Error("Textarea did not mount");
  }
  Object.defineProperty(textarea, "scrollHeight", {
    configurable: true,
    get: () => (textarea.value ? 256 : 40),
  });
  await show("long draft");
  expect(textarea.style.height).toBe("136px");
  expect(textarea.style.overflowY).toBe("auto");
  await show();
  expect(textarea.style.height).toBe("40px");
  expect(textarea.style.overflowY).toBe("hidden");
});

test("emoji columns follow the available width and preserve a usable cell on narrow layouts", async () => {
  const { emojiColumnCount } = await import("./message-reaction-picker");
  expect(emojiColumnCount(0)).toBe(1);
  expect(emojiColumnCount(320)).toBe(6);
  expect(emojiColumnCount(920)).toBe(20);
});

async function selectTool(value: string) {
  await act(() => {
    root.render(
      <Tabs value={value}>
        <MessageGifTab active={value === "gifs"}>
          <input aria-label="Search GIFs" />
        </MessageGifTab>
      </Tabs>
    );
  });
}

test("composer GIF search mounts on demand and survives switching tools", async () => {
  await selectTool("attach");
  expect(dom.document.querySelector("input")).toBeNull();
  await selectTool("gifs");
  const search = dom.document.querySelector("input");
  if (!search) {
    throw new Error("Missing GIF search");
  }
  search.value = "waving cat";
  await selectTool("emoji");
  expect(search.isConnected).toBe(true);
  expect(search.parentElement?.hidden).toBe(true);
  await selectTool("gifs");
  expect(search.parentElement?.hidden).toBe(false);
  expect(dom.document.querySelector("input")?.value).toBe("waving cat");
});
