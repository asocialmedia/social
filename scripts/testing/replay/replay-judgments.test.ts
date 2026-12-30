import { expect, setSystemTime, test } from "bun:test";

import { generate } from "./replay-fixtures";
import { grades, scorePage } from "./replay-judgments";
import { blindReview } from "./replay-review";

test("a review cannot silently change edition, duplicate a token or omit a negative reason", async () => {
  const f = generate("returning", "personalized", 7, "holdout");
  setSystemTime(f.now);
  try {
    const rows = await blindReview(f, 7);
    const { sheet } = rows[0];
    expect(grades(rows, [sheet]).size).toBe(0);
    expect(() => grades(rows, [sheet, sheet])).toThrow();
    expect(() =>
      grades(rows, [{ ...sheet, description: "different" }])
    ).toThrow();
    expect(() =>
      grades(rows, [
        {
          ...sheet,
          grade: 0,
          distinct: true,
          newInformation: false,
          usefulNow: false,
        },
      ])
    ).toThrow();
  } finally {
    setSystemTime();
  }
});

test("unknown history and ungraded positions are distinct from negative judgments", async () => {
  const f = generate("cold", "personalized", 7, "holdout");
  setSystemTime(f.now);
  try {
    const rows = (await blindReview(f, 7)).slice(0, 3);
    rows[1].join.story = rows[0].join.story;
    rows[2].join.story = "other";
    const ids = rows.map((r) => r.join.id);
    const ratings = grades(
      rows,
      rows.map(({ sheet }, i) => ({
        ...sheet,
        grade: [3, 2, 1][i],
        distinct: i !== 1,
        newInformation: true,
        usefulNow: true,
        negativeReason: i === 2 ? "weak" : null,
      }))
    );
    expect(scorePage(rows, ratings, ids, [])).toMatchObject({
      relevantUnseen: 1,
      ndcg10: 1,
      pooledRecall20: 1,
      firstRelevantRank: 1,
    });
    expect(scorePage(rows, ratings, ids, null).relevantUnseen).toBeNull();
    expect(
      scorePage(rows, ratings, ids, [rows[0].join.story]).relevantUnseen
    ).toBe(0);
    ratings.delete(rows[0].join.token);
    expect(scorePage(rows, ratings, ids, [])).toMatchObject({
      unjudged: 1,
      relevantUnseen: null,
      ndcg10: null,
      pooledRecall20: null,
    });
  } finally {
    setSystemTime();
  }
});
