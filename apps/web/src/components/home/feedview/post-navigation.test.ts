import { expect, test } from "bun:test";

import { openPostRoute } from "./post-navigation";

test("rapid taps push one gallery and a different origin can navigate immediately", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const location = { href: "https://asocialmedia.cc/bookmarks" };
  Object.defineProperty(globalThis, "window", {
    value: { location },
    configurable: true,
  });
  try {
    const visits: string[] = [];
    const push = (path: string) => {
      visits.push(path);
    };
    openPostRoute(push, "/posts/example/media/2");
    openPostRoute(push, "/posts/example/media/2");
    openPostRoute(push, "/posts/example");
    expect(visits).toEqual(["/posts/example/media/2"]);
    location.href = "https://asocialmedia.cc/posts/example";
    openPostRoute(push, "/posts/example/media/1");
    expect(visits).toHaveLength(2);
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, "window", previous);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
});
