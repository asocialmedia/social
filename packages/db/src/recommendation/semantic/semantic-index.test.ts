import { expect, test } from "bun:test";

import { semanticBuckets } from "./semantic-index";

const vector = Array.from({ length: 384 }, (_, index) => (index === 0 ? 1 : 0));

test("semantic buckets are deterministic, reject invalid vectors, and isolate model versions", () => {
  expect(semanticBuckets("model-a", vector)).toEqual(
    semanticBuckets("model-a", vector)
  );
  expect(new Set(semanticBuckets("model-a", vector)).size).toBe(8);
  expect(
    semanticBuckets("model-b", vector).some((key) =>
      semanticBuckets("model-a", vector).includes(key)
    )
  ).toBe(false);
  expect(semanticBuckets("model-a", [1, 0])).toEqual([]);
  expect(
    semanticBuckets(
      "model-a",
      Array.from({ length: 384 }, () => 0)
    )
  ).toEqual([]);
});
