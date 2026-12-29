import { expect, test } from "bun:test";

import {
  installSegment,
  semanticMatches,
  semanticNeighbors,
} from "./semantic-retrieval";

test("semantic outliers require a supported anchor, the same protocol and a fresh snapshot", () => {
  const root = crypto.randomUUID();
  const docs = new Map(
    Array.from(
      { length: 200 },
      (_, i) => [String(i), new Float32Array([0, 1])] as const
    )
  );
  const anchor = new Float32Array([1, 0]);
  docs.set("related", anchor);
  installSegment("world", docs, new Map([[root, anchor]]), 1000);
  expect([...semanticMatches("world", [root], 1001)]).toEqual(["related"]);
  expect(semanticMatches("world", ["unseen"], 1001).size).toBe(0);
  expect(semanticMatches("mastodon", [root], 1001).size).toBe(0);
  expect(semanticMatches("world", [root], 151_000).size).toBe(0);
  installSegment("world", new Map(), new Map(), 1002);
  expect(semanticMatches("world", [root], 1003).size).toBe(0);
});

test("unfamiliar labels need reciprocal support and expire with the public edition", () => {
  const root = crypto.randomUUID();
  const other = crypto.randomUUID();
  const anchors = new Map([
    [root, new Float32Array([1, 0, 0])] as const,
    [other, new Float32Array([0.8, 0.6, 0])] as const,
    ...Array.from(
      { length: 60 },
      (_, i) => [String(i), new Float32Array([0, 0, 1])] as const
    ),
  ]);
  installSegment("world", new Map(), anchors, 200);
  expect(semanticNeighbors([root], 201)).toEqual([other]);
  expect(semanticNeighbors([other], 201)).toEqual([root]);
  expect(semanticNeighbors([root], 180_000)).toEqual([]);
  for (let i = 0; i < 5; i += 1) {
    anchors.set(`hub${i}`, new Float32Array([0.79, 0.61, 0]));
  }
  installSegment("world", new Map(), anchors, 202);
  expect(semanticNeighbors([root], 203)).toEqual([]);
});
