import { afterAll, expect, test } from "bun:test";

import { Window } from "happy-dom";

import { attachSidebarSwipe } from "./use-sidebar-swipe";

const dom = new Window();
const bindings = {
  Element: dom.Element,
  document: dom.document,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  window: dom,
};
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries(bindings)) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
  await dom.happyDOM.close();
});

function setup(side: "left" | "right", opened = false) {
  const host = document.createElement("div");
  const target = document.createElement("div");
  document.body.append(host);
  host.append(target);
  host.getBoundingClientRect = () => new dom.DOMRect(0, 0, 400, 800);
  if (opened) {
    target.dataset.sidebarDrawer = side;
    target.dataset.state = "open";
    Object.defineProperty(target, "offsetWidth", { value: 304 });
  }
  const states: boolean[] = [];
  const detach = attachSidebarSwipe(host, side, (open) => states.push(open));
  const touch = (type: string, x: number, y = 200, fingers = 1) => {
    const event = Object.assign(
      new dom.Event(type, { bubbles: true, cancelable: true }),
      {
        touches: Array.from({ length: fingers }, () => ({
          clientX: x,
          clientY: y,
        })),
      }
    );
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { host, target, states, touch, detach };
}

for (const side of ["left", "right"] as const) {
  const start = side === "left" ? 20 : 380;
  const sign = side === "left" ? 1 : -1;
  test(`${side} edge drags follow the finger and release into an open drawer`, () => {
    const { host, states, touch } = setup(side);
    touch("touchstart", start);
    expect(touch("touchmove", start + sign * 152)).toBe(true);
    expect(Number(host.style.getPropertyValue("--sidebar-drag"))).toBeCloseTo(
      0.5
    );
    touch("touchend", start + sign * 152);
    expect(states.at(-1)).toBe(true);
    expect(Object.hasOwn(host.dataset, "sidebarDragging")).toBe(false);
    expect(host.style.getPropertyValue("--sidebar-drag")).toBe("");
  });
  test(`${side} drawer can close from the middle and returns on cancellation`, () => {
    const { states, touch } = setup(side, true);
    touch("touchstart", 200);
    touch("touchmove", 200 - sign * 110);
    touch("touchcancel", 200);
    expect(states.at(-1)).toBe(true);
    touch("touchstart", 200);
    touch("touchmove", 200 - sign * 110);
    touch("touchend", 200 - sign * 110);
    expect(states.at(-1)).toBe(false);
  });
}

test("rails and category chips keep edge swipes even at a scroll boundary", () => {
  const { host, target, touch, states } = setup("right");
  const track = document.createElement("div");
  track.dataset.sidebarScrollX = "";
  host.append(track);
  track.append(target);
  touch("touchstart", 390);
  expect(touch("touchmove", 210)).toBe(false);
  touch("touchend", 210);
  expect(states).toEqual([]);
});

test("vertical intent, pinches, opposite swipes and central starts never capture a drag", () => {
  const { touch, states, detach } = setup("left");
  touch("touchstart", 18);
  expect(touch("touchmove", 22, 234)).toBe(false);
  expect(touch("touchmove", 180, 239)).toBe(false);
  touch("touchstart", 18, 200, 2);
  expect(touch("touchmove", 160)).toBe(false);
  touch("touchstart", 24);
  expect(touch("touchmove", 4)).toBe(false);
  expect(touch("touchmove", 150)).toBe(false);
  touch("touchstart", 130);
  expect(touch("touchmove", 260)).toBe(false);
  detach();
  touch("touchstart", 18);
  expect(touch("touchmove", 160)).toBe(false);
  expect(states).toEqual([]);
});
