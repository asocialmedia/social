import { expect, test } from "bun:test";

import { discoveryCacheKey } from "./discovery-cache";

test("cache identity includes algorithm, language, and recommendation topics", () => {
  const key = discoveryCacheKey("latest", "en", []);
  expect(discoveryCacheKey("trending", "en", [])).not.toBe(key);
  expect(discoveryCacheKey("latest", "fr", [])).not.toBe(key);
  expect(discoveryCacheKey("latest", "en", ["science"])).not.toBe(key);
});
