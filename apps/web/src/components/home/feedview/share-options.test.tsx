import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { ShareOptions } from "./share-options";

test("the social row only moves when a user scrolls or chooses an arrow", async () => {
  const dom = new Window();
  const globals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    document: dom.document,
    window: dom,
  })) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host as unknown as HTMLElement);
  try {
    await act(() =>
      root.render(
        <ShareOptions>
          <button type="button">Email</button>
        </ShareOptions>
      )
    );
    const row = host.querySelector("section > div:last-child");
    if (!row) {
      throw new Error("Missing social row");
    }
    const scroll = mock();
    Object.defineProperty(row, "scrollBy", { value: scroll });
    expect(row.textContent).toBe("Email");
    expect(host.querySelectorAll("button")).toHaveLength(3);
    expect(row.scrollLeft).toBe(0);
    expect(scroll).not.toHaveBeenCalled();
    host.querySelector("button[aria-label='Next destinations']")?.click();
    expect(scroll).toHaveBeenLastCalledWith({ left: 152 });
    host.querySelector("button[aria-label='Previous destinations']")?.click();
    expect(scroll).toHaveBeenLastCalledWith({ left: -152 });
  } finally {
    await act(() => root.unmount());
    await dom.happyDOM.close();
    for (const [key, descriptor] of globals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});
