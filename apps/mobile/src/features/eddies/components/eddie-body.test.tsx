import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useLayoutEffect } from "react";
import type { ReactNode, MouseEventHandler } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window();
const initial = { document: globalThis.document, window: globalThis.window };
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
});
afterAll(async () => {
  await dom.happyDOM.close();
  Object.assign(globalThis, initial, { IS_REACT_ACT_ENVIRONMENT: false });
});

let fontScale = 1;
function View({
  children,
  onLayout,
  style,
}: {
  children: ReactNode;
  onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void;
  style?: { maxHeight: number };
}) {
  useLayoutEffect(() => {
    if (typeof children === "number") {
      onLayout?.({ nativeEvent: { layout: { height: children } } });
    }
  }, [children, onLayout]);
  return <div data-limit={style?.maxHeight}>{children}</div>;
}
mock.module("react-native", () => ({
  View,
  Text: "span",
  useWindowDimensions: () => ({ fontScale }),
  Pressable: ({
    children,
    onPress,
    accessibilityState,
  }: {
    children: ReactNode;
    onPress: MouseEventHandler<HTMLButtonElement>;
    accessibilityState: { expanded: boolean };
  }) => (
    <button
      type="button"
      aria-expanded={accessibilityState.expanded}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: { auxLink: "gray" } }),
}));
const { EddieBody } = await import("./eddie-body");

test("only overflowing replies toggle, independently of siblings and the parent post", async () => {
  const element = document.createElement("div");
  const root = createRoot(element);
  const openPost = mock();
  const parent = document.createElement("div");
  parent.append(element);
  parent.addEventListener("click", openPost);
  const render = (id: string) =>
    act(() =>
      root.render(
        <>
          <EddieBody key={id} lineHeight={22}>
            {220}
          </EddieBody>
          <EddieBody lineHeight={22}>{132}</EddieBody>
          <EddieBody lineHeight={22}>{110}</EddieBody>
        </>
      )
    );
  await render("first");
  const toggles = () =>
    [...element.querySelectorAll("button")].map((button) => button.textContent);
  expect(toggles()).toEqual(["Show more", "Show more"]);
  await act(() => element.querySelector("button")?.click());
  expect(toggles()).toEqual(["Show less", "Show more"]);
  expect(element.querySelector("button")?.getAttribute("aria-expanded")).toBe(
    "true"
  );
  expect(element.querySelectorAll("[data-limit]")).toHaveLength(2);
  expect(openPost).not.toHaveBeenCalled();
  await act(() => element.querySelector("button")?.click());
  expect(toggles()).toEqual(["Show more", "Show more"]);
  await act(() => element.querySelector("button")?.click());
  await render("recycled");
  expect(toggles()).toEqual(["Show more", "Show more"]);
  fontScale = 1.5;
  await render("recycled");
  expect(toggles()).toEqual(["Show more"]);
  await act(() => root.unmount());
});
