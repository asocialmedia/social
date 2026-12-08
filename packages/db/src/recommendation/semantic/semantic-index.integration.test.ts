import { afterAll, expect, test } from "bun:test";

import { redis } from "../../redis";
import {
  indexPostEmbedding,
  retrieveSemanticCandidates,
  semanticBuckets,
} from "./semantic-index";

const vector = Array.from({ length: 384 }, (_, index) => (index === 0 ? 1 : 0));

afterAll(() => {
  redis.disconnect();
});

test("reindexing a post removes old model memberships and deduplicates retrieval", async () => {
  const postId = crypto.randomUUID();
  const firstModel = crypto.randomUUID();
  const secondModel = crypto.randomUUID();
  const buckets = [
    ...semanticBuckets(firstModel, vector),
    ...semanticBuckets(secondModel, vector),
  ];
  try {
    await indexPostEmbedding(postId, firstModel, vector, Date.now());
    expect(await retrieveSemanticCandidates(firstModel, vector)).toEqual([
      postId,
    ]);
    await indexPostEmbedding(postId, secondModel, vector, Date.now());
    expect(await retrieveSemanticCandidates(firstModel, vector)).toEqual([]);
    expect(await retrieveSemanticCandidates(secondModel, vector)).toEqual([
      postId,
    ]);
  } finally {
    await redis.del(`rec:semantic:membership:${postId}`, ...buckets);
  }
});
