import { describe, expect, test } from "bun:test";

import { postEnterAnimation } from "./navigation-motion";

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
