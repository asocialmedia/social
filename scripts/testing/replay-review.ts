import { setSystemTime } from "bun:test";

import { replay } from "./replay-feed";
import { generate, cohorts } from "./replay-fixtures";
import type { Fixture } from "./replay-fixtures";
import { identity } from "./replay-inventory";

export async function blindReview(f: Fixture, seed: number) {
  // Keep the join in the caller's restricted output only.
  let state = seed + 1;
  const random = () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  const control = await replay(f);
  const mmr = await replay(f, "mmr");
  const fusion = await replay(f, "rrf");
  const pool = new Set(
    [control, mmr, fusion].flatMap((report) => report.ids.slice(0, 20))
  );
  const deep = control.ranked.filter((id) => !pool.has(id));
  const index = new Map(f.rows.map((row) => [identity(row), row]));
  for (const source of ["bluesky", "mastodon"]) {
    const stratum = deep.filter((id) => index.get(id)?.source === source);
    for (let i = 0; i < 3 && stratum.length; i += 1) {
      const [id] = stratum.splice(Math.floor(random() * stratum.length), 1);
      pool.add(id);
    }
  }
  return [...pool]
    .map((id) => ({ id, order: random() }))
    .toSorted((a, b) => a.order - b.order)
    .map(({ id }, position) => {
      const row = index.get(id)!;
      const token = [f.edition, f.cohort, position].join("-");
      return {
        sheet: {
          token,
          persona: f.cohort,
          topic: row.topic,
          language: row.language,
          format: row.format,
          ageMinutes: (f.now - row.published) / 60000,
          description:
            "Field notes from " +
            row.story +
            " on " +
            row.topic +
            " by " +
            row.actor,
          grade: null,
          distinct: null,
          newInformation: null,
          usefulNow: null,
          negativeReason: null,
        },
        join: {
          token,
          id,
          revision: row.revision,
          story: row.story,
          secondReview: position % 5 === 0,
        },
      };
    });
}

if (import.meta.main) {
  const edition = Bun.argv.includes("--holdout") ? "holdout" : "tune";
  const f = generate("cold", "personalized", 7, edition);
  setSystemTime(f.now);
  const rows = (
    await Promise.all(
      cohorts.map((c) =>
        blindReview(generate(c, "personalized", 7, edition), 7)
      )
    )
  ).flat();
  console.log(
    JSON.stringify(
      rows.map((row) => (Bun.argv.includes("--key") ? row.join : row.sheet)),
      null,
      2
    )
  );
}
