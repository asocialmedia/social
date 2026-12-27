import { afterAll, expect, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { PortableIdentity } from "./portable-identity";

const dom = new Window({ url: "http://localhost:3000" });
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

const host = dom.document.createElement("div");
dom.document.body.append(host);
const root = createRoot(host as unknown as HTMLElement);

afterAll(async () => {
  await act(() => root.unmount());
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("removing a backup allows selecting the same file again", async () => {
  await act(() => root.render(<PortableIdentity userId="test" restoreOnly />));
  const details = host.querySelector("details");
  if (!(details instanceof dom.HTMLDetailsElement)) {
    throw new TypeError("Missing restore panel");
  }
  await act(() => {
    details.open = true;
    details.dispatchEvent(new dom.Event("toggle"));
  });
  const picker = host.querySelector('input[type="file"]');
  if (!(picker instanceof dom.HTMLInputElement)) {
    throw new TypeError("Missing backup input");
  }
  const backup = new dom.File(["fixture"], "backup.age");
  const selectBackup = () => {
    picker.files.push(backup);
    picker.dispatchEvent(new dom.Event("change", { bubbles: true }));
  };
  await act(selectBackup);
  expect(host.textContent).toContain(backup.name);
  const remove = host.querySelector('[aria-label="Remove selected file"]');
  if (!(remove instanceof dom.HTMLButtonElement)) {
    throw new TypeError("Missing remove button");
  }
  await act(() => remove.click());
  expect(host.textContent).toContain("No file chosen");
  expect(picker.value).toBe("");
  await act(selectBackup);
  expect(host.textContent).toContain(backup.name);
  expect(picker.files).toHaveLength(0);
});
