import { afterEach, beforeEach, expect, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

import { MessageOptionsMenu } from "./message-options-menu";

let dom: Window;
let root: Root;
const originalGlobals = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  dom = new Window({ url: "http://localhost:3000" });
  for (const [key, value] of Object.entries({
    HTMLElement: dom.HTMLElement,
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

const noop = () => {};

test("retained chat actions keep Copy and Select without writes", async () => {
  await act(() =>
    root.render(
      <MessageOptionsMenu
        anchorRect={{ top: 20, bottom: 60, left: 10, right: 100 }}
        canDeleteForEveryone={false}
        canEdit={false}
        createdAt={new Date()}
        editedAt={null}
        onClose={noop}
        onCopy={noop}
        onDeleteForEveryone={noop}
        onEdit={noop}
        onReact={noop}
        onSelect={noop}
        preferEnd={false}
        presentation="sheet"
        receipt={null}
      />
    )
  );
  const actions = Array.from(
    dom.document.querySelectorAll("button"),
    (button) => button.textContent
  );
  expect(actions).toContain("Copy");
  expect(actions).toContain("Select");
  expect(actions).not.toContain("Forward");
  expect(actions).not.toContain("Delete for me");
  expect(actions).not.toContain("Reply");
  expect(
    dom.document.querySelector('[aria-label="Choose a reaction"]')
  ).toBeNull();
});

test("forward row renders after Select and invokes onForward", async () => {
  let forwarded = 0;
  await act(() =>
    root.render(
      <MessageOptionsMenu
        anchorRect={{ top: 20, bottom: 60, left: 10, right: 100 }}
        canDeleteForEveryone={false}
        canEdit={false}
        createdAt={new Date()}
        editedAt={null}
        onClose={noop}
        onCopy={noop}
        onDeleteForEveryone={noop}
        onEdit={noop}
        onForward={() => {
          forwarded += 1;
        }}
        onReact={noop}
        onSelect={noop}
        preferEnd={false}
        presentation="sheet"
        receipt={null}
      />
    )
  );
  const buttons = [...dom.document.querySelectorAll("button")];
  const labels = buttons.map((button) => button.textContent);
  expect(labels.indexOf("Forward")).toBe(labels.indexOf("Select") + 1);
  const forwardButton = buttons.find(
    (button) => button.textContent === "Forward"
  );
  await act(() => {
    forwardButton?.click();
  });
  expect(forwarded).toBe(1);
});
