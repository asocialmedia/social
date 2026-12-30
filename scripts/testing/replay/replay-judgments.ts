import { setSystemTime } from "bun:test";

import { z } from "zod";

import { replay } from "./replay-feed";
import { cohorts, generate } from "./replay-fixtures";
import { blindReview } from "./replay-review";

const grade = z.int().min(0).max(3).nullable();
const sheet = z
  .array(
    z.strictObject({
      token: z.string().max(100),
      persona: z.string().max(40),
      format: z.string().max(20),
      topic: z.string().max(50),
      language: z.string().max(10),
      ageMinutes: z.number().nonnegative(),
      description: z.string().max(300),
      grade,
      distinct: z.boolean().nullable(),
      newInformation: z.boolean().nullable(),
      usefulNow: z.boolean().nullable(),
      negativeReason: z.string().trim().min(1).max(160).nullable(),
    })
  )
  .max(1000);
type Review = Awaited<ReturnType<typeof blindReview>>[number];

export function grades(rows: Review[], input: unknown) {
  const records = sheet.safeParse(input);
  if (!records.success) throw new Error("Invalid review fields");
  const expected = new Map(rows.map((row) => [row.sheet.token, row]));
  const result = new Map<string, number>();
  for (const item of records.data) {
    const row = expected.get(item.token);
    if (
      !row ||
      row.sheet.description !== item.description ||
      row.sheet.persona !== item.persona ||
      row.sheet.format !== item.format ||
      row.sheet.topic !== item.topic ||
      row.sheet.language !== item.language ||
      row.sheet.ageMinutes !== item.ageMinutes
    )
      throw new Error("Duplicate or mismatched review");
    expected.delete(item.token);
    if (item.grade === null) continue;
    if (
      item.distinct === null ||
      item.usefulNow === null ||
      item.newInformation === null ||
      (item.grade < 2 && !item.negativeReason)
    )
      throw new Error("Incomplete review");
    result.set(item.token, item.grade);
  }
  return result;
}

function dcg(values: number[]) {
  return values
    .slice(0, 10)
    .reduce(
      (total, value, index) => total + (2 ** value - 1) / Math.log2(index + 2),
      0
    );
}

export function scorePage(
  rows: Review[],
  ratings: ReadonlyMap<string, number>,
  ids: string[],
  visible: string[] | null
) {
  const index = new Map(rows.map(({ join }) => [join.id, join]));
  const head = ids.slice(0, 20).map((id) => {
    const row = index.get(id);
    if (!row) throw new Error("Missing pooled candidate");
    return { story: row.story, rating: ratings.get(row.token) };
  });
  const values = head.flatMap(({ rating }) =>
    rating === undefined ? [] : [rating]
  );
  const pool = rows.flatMap(({ join }) =>
    ratings.has(join.token) ? [ratings.get(join.token)!] : []
  );
  const complete = values.length === head.length;
  const all = complete && pool.length === rows.length;
  const ideal = dcg(pool.toSorted((a, b) => b - a));
  const relevant = pool.filter((v) => v >= 2).length;
  const stories = new Set(
    head
      .filter(({ rating }) => rating !== undefined && rating >= 2)
      .map((x) => x.story)
  );
  const first = values.findIndex((v) => v >= 2);
  return {
    size: head.length,
    unjudged: head.length - values.length,
    relevantUnseen:
      complete && visible
        ? [...stories].filter((story) => !visible.includes(story)).length
        : null,
    firstRelevantRank: complete && first >= 0 ? first + 1 : null,
    ndcg10: all && ideal ? dcg(values) / ideal : null,
    pooledRecall20:
      all && relevant ? values.filter((v) => v >= 2).length / relevant : null,
  };
}

if (import.meta.main) {
  const inputs = Bun.argv.slice(2);
  if (inputs.length < 1 || inputs.length > 2)
    throw new Error("Supply a primary sheet and optional second sheet");
  const fixtures = cohorts.map((cohort) =>
    generate(cohort, "personalized", 7, "holdout")
  );
  setSystemTime(fixtures[0].now);
  const sets = await Promise.all(fixtures.map((f) => blindReview(f, 7)));
  const pool = sets.flat();
  const read = async (path: string) => {
    const file = Bun.file(path);
    if (file.size > 2_000_000) throw new Error("Oversized sheet");
    return grades(pool, await file.json().catch(() => null));
  };
  const primary = await read(inputs[0]);
  const secondary = inputs[1]
    ? await read(inputs[1])
    : new Map<string, number>();
  const overlap = [...primary].filter(([token]) => secondary.has(token));
  const contexts = await Promise.all(
    fixtures.map(async (f, i) => {
      async function score(policy: "control" | "mmr" | "rrf") {
        const report = await replay(f, policy);
        return scorePage(sets[i], primary, report.ids, f.visibleStories);
      }
      const control = await score("control");
      const mmr = await score("mmr");
      const rrf = await score("rrf");
      const delta = (variant: typeof control) =>
        variant.relevantUnseen === null || control.relevantUnseen === null
          ? null
          : variant.relevantUnseen - control.relevantUnseen;
      return {
        cohort: f.cohort,
        control,
        mmr,
        rrf,
        mmrDelta: delta(mmr),
        rrfDelta: delta(rrf),
      };
    })
  );
  function paired(key: "mmrDelta" | "rrfDelta") {
    const values = contexts.flatMap((row) =>
      row[key] === null ? [] : [row[key]]
    );
    return {
      contexts: values.length,
      mean: values.length
        ? values.reduce((a, b) => a + b, 0) / values.length
        : null,
    };
  }
  console.log(
    JSON.stringify(
      {
        generated: true,
        pooled: pool.length,
        graded: primary.size,
        overlap: overlap.length,
        disagreements: overlap.filter(
          ([token, value]) => secondary.get(token) !== value
        ).length,
        mmr: paired("mmrDelta"),
        rrf: paired("rrfDelta"),
        contexts,
      },
      null,
      2
    )
  );
}
