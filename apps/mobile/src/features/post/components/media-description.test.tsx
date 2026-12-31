import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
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

function Content({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}
mock.module("react-native", () => ({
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
  ScrollView: Content,
  Text: Content,
  useWindowDimensions: () => ({ height: 800 }),
}));
mock.module("lucide-react-native", () => ({ AlignLeft: () => null }));
mock.module("@/components/surface/recipes", () => ({
  ALT_BADGE_GRADIENT: [],
  ALT_BADGE_SHADOWS: [],
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: Content,
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: { inputText: "white" } }),
}));
mock.module("@/components/surface/dialog-panel", () => ({
  DialogPanel: ({
    children,
    title,
    onClose,
  }: {
    children: ReactNode;
    title: string;
    onClose: () => void;
  }) => (
    <section>
      <button type="button" onClick={onClose}>
        Close
      </button>
      {title}
      {children}
    </section>
  ),
}));
const { MediaDescription, mediaDescription } =
  await import("./media-description");

test("a long description appears only inside the dismissible panel", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const altText = "A page of printed text. ".repeat(120).trim();
  await act(() =>
    root.render(
      <MediaDescription
        media={{ id: "photo", altText, generatedAltText: "fallback" }}
        username="author"
      />
    )
  );
  expect(container.textContent).toBe("ALT");
  await act(() => container.querySelector("button")?.click());
  expect(container.querySelector("section")?.textContent).toContain(altText);
  expect(container.textContent).not.toContain("fallback");
  await act(() =>
    container.querySelector<HTMLButtonElement>("section button")?.click()
  );
  expect(container.textContent).toBe("ALT");
  await act(() =>
    root.render(
      <MediaDescription
        media={{ id: "photo", altText: "   " }}
        username="author"
      />
    )
  );
  expect(container.querySelector("button")).toBeNull();
  await act(() => root.unmount());
});

test("empty author descriptions fall back to generated text", () => {
  expect(
    mediaDescription({ id: "a", altText: " ", generatedAltText: " generated " })
  ).toBe("generated");
});
