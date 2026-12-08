import { describe, expect, test } from "bun:test";

import * as snapshot from "./trending-snapshot";

describe("trending snapshot cursors", () => {
  test("round-trips generation, score, and post id", () => {
    const encoded = snapshot.encodeTrendingCursor({
      generation: "b",
      postId: "post-123",
      score: 7.25,
    });
    expect(encoded.startsWith("tz1.")).toBe(true);
    expect(snapshot.decodeTrendingCursor(encoded)).toEqual({
      generation: "b",
      postId: "post-123",
      score: 7.25,
    });
  });

  test("rejects foreign cursors and malformed payloads", () => {
    // A legacy bare post id must never be mistaken for a snapshot cursor.
    expect(
      snapshot.decodeTrendingCursor("cmsoxrlww0000m3vnr2xf0v6h")
    ).toBeNull();
    expect(snapshot.decodeTrendingCursor()).toBeNull();
    expect(snapshot.decodeTrendingCursor("")).toBeNull();
    expect(snapshot.decodeTrendingCursor("tz1.not-valid-base64!!!")).toBeNull();
    const wrongTypes = Buffer.from(
      JSON.stringify({ g: "a", i: 5, s: "fast" })
    ).toString("base64url");
    expect(snapshot.decodeTrendingCursor(`tz1.${wrongTypes}`)).toBeNull();
    const nanScore = Buffer.from(
      JSON.stringify({ g: "a", i: "p", s: "NaN" })
    ).toString("base64url");
    expect(snapshot.decodeTrendingCursor(`tz1.${nanScore}`)).toBeNull();
  });
});

describe("withUniqueTiebreak", () => {
  test("gives equal scores a strict descending order across ranks", () => {
    const [first, second, third] = [12, 12, 12].map((score, rank) =>
      snapshot.withUniqueTiebreak(score, rank)
    );
    expect(first).toBeGreaterThan(second as number);
    expect(second).toBeGreaterThan(third as number);
    // The perturbation is invisible relative to the score itself.
    expect(first).toBeCloseTo(12, 3);
  });

  test("preserves ordering of distinct scores, including negatives", () => {
    const ranked = [40, 0, -50].map((score, rank) =>
      snapshot.withUniqueTiebreak(score, rank)
    );
    for (let index = 1; index < ranked.length; index += 1) {
      const previous = ranked[index - 1] ?? 0;
      expect(previous).toBeGreaterThan(ranked[index] ?? 0);
    }
  });
});
