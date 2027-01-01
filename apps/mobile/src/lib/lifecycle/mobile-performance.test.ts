import { expect, test } from "bun:test";

import { deliveryDuration } from "./mobile-performance";

test("only real monotonic samples within the delivery contract are reported", () => {
  expect(deliveryDuration(50, 50)).toBeNull();
  expect(deliveryDuration(50, 49)).toBeNull();
  expect(deliveryDuration(12, 61_000)).toBeNull();
  expect(deliveryDuration(10.1, 211.7)).toBe(202);
});
