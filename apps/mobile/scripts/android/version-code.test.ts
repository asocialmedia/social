import { expect, test } from "bun:test";

import { androidVersionCode } from "../../app.config";

test("separate CI releases advance independently of a shared app version", () => {
  expect(androidVersionCode("1")).toBeGreaterThan(419);
  expect(androidVersionCode("22")).toBe(androidVersionCode("21") + 1);
  expect(androidVersionCode("22")).toBe(1_000_022);
  expect(androidVersionCode(undefined, "501")).toBe(501);
  for (const bad of ["", "0", "1.5", "NaN", "2100000000"]) {
    expect(() => androidVersionCode(bad)).toThrow();
  }
});
