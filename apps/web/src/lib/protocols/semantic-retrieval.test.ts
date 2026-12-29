import { expect, test } from "bun:test";

import { installSegment, semanticMatches } from "./semantic-retrieval";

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
