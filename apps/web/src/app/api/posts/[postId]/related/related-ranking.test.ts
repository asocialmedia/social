import { describe, expect, test } from "bun:test";

import { cosineSimilarity } from "./cosine-similarity";

describe("Related Posts semantic ranking", () => {
  test("ranks higher for aligned embeddings", () => {
    const origin = [1, 0, 0, 0];
    const candidateA = [0.9, 0.1, 0, 0];
    const candidateB = [0, 0, 1, 0];

    const simA = cosineSimilarity(origin, candidateA);
    const simB = cosineSimilarity(origin, candidateB);

    expect(simA).toBeGreaterThan(simB);
    expect(simA).toBeGreaterThan(0.9);
  });

  test("handles empty or mismatched vectors safely", () => {
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
  });
});
