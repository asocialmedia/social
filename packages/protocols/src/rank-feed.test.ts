import { expect, test } from "bun:test";

import { encodeRankTask } from "./rank-feed";

const defaults = [30, 20, 15, 10, 10, 10, 5];

test.each([
  { raw: undefined, expected: defaults },
  { raw: "1,2,3,4,5,6,255", expected: [1, 2, 3, 4, 5, 6, 255] },
  { raw: "0,0,0,0,0,0,0", expected: defaults },
  { raw: "1,2,3,4,5,6", expected: defaults },
  { raw: "1,2,3,4,5,6,256", expected: defaults },
  { raw: "1,2,3,4,5,6,invalid", expected: defaults },
])("ranking task validates source weights $raw", ({ raw, expected }) => {
  const saved = process.env.ASM_FEED_WEIGHTS;
  try {
    if (raw === undefined) {
      delete process.env.ASM_FEED_WEIGHTS;
    } else {
      process.env.ASM_FEED_WEIGHTS = raw;
    }
    const { payload } = encodeRankTask(
      [{ post: { id: "post", authorId: "author" }, score: 1, sourceMask: 1 }],
      { pageSize: 1 }
    );
    expect(JSON.parse(payload)).toMatchObject({ weights: expected });
  } finally {
    if (saved === undefined) {
      delete process.env.ASM_FEED_WEIGHTS;
    } else {
      process.env.ASM_FEED_WEIGHTS = saved;
    }
  }
});
