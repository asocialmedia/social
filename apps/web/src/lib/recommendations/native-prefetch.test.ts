import { expect, test } from "bun:test";

import { nativePrefetch, warmImpressionSurface } from "./native-prefetch";

test("only speculative first pages defer the delivery write", () => {
  expect(
    nativePrefetch(new URLSearchParams("prefetch=1&network=default"))
  ).toBe(true);
  for (const query of [
    "",
    "prefetch=1&cursor=opaque",
    "prefetch=1&cursor=",
    "prefetch=1&initialId=post",
    "prefetch=1&refresh=1",
  ]) {
    expect(nativePrefetch(new URLSearchParams(query))).toBe(false);
  }
});
test("only existing native surfaces on verified ASM impressions qualify", () => {
  expect(
    warmImpressionSurface({
      source: "asm",
      historySurface: "home:gust:personalized",
    })
  ).toBe("home:gust:personalized");
  expect(
    warmImpressionSurface({
      source: "asm",
      historySurface: "explore:post:trending",
    })
  ).toBe("explore:post:trending");
  expect(
    warmImpressionSurface({
      source: "bluesky",
      historySurface: "home:post:latest",
    })
  ).toBeNull();
  expect(warmImpressionSurface({ source: "asm" })).toBeNull();
  expect(
    warmImpressionSurface({
      source: "asm",
      historySurface: "other:post:latest",
    })
  ).toBeNull();
});
