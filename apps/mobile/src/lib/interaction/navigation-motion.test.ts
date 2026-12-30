import { describe, expect, test } from "bun:test";

import { pageTransition, postEnterAnimation } from "./navigation-motion";

describe("stable post navigation transitions", () => {
  test("cold restored routes stay still", () => {
    expect(postEnterAnimation(false)).toBe("none");
  });
  test("Android crossfades both directions and iOS keeps its native gesture", () => {
    expect(postEnterAnimation(true, "android")).toBe("fade");
    expect(postEnterAnimation(true, "ios")).toBe("default");
  });
  test("reduced motion skips the route animation", () => {
    expect(postEnterAnimation(true, "android", true)).toBe("none");
    expect(postEnterAnimation(true, "ios", true)).toBe("none");
  });
});

describe("page switches", () => {
  test("restoration and reduced motion skip push and pop across navigators", () => {
    for (const platform of ["android", "ios"]) {
      expect(pageTransition(false, platform, false)).toEqual({
        animation: "none",
      });
      expect(pageTransition(true, platform, true)).toEqual({
        animation: "none",
      });
    }
  });

  test("Android uses the paired native resources and iOS uses a short lift", () => {
    expect(pageTransition(true, "android", false)).toEqual({
      animation: "ios_from_right",
    });
    expect(pageTransition(true, "ios", false)).toEqual({
      animation: "fade_from_bottom",
      animationDuration: 240,
    });
  });
});
