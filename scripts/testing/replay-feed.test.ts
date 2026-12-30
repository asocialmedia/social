import { afterEach, expect, setSystemTime, test } from "bun:test";

import { compare, replay } from "./replay-feed";
import { cohorts, fixtureSchema, generate, modes } from "./replay-fixtures";
import {
  currentWindow,
  mediaLoss,
  reconcile,
  revisionKey,
} from "./replay-inventory";
import { fuse, observation, retrieve, supplyEstimate } from "./replay-policies";
import { densityProbe } from "./replay-semantic";

afterEach(() => setSystemTime());

test("the captured edition has stable order, no extra retrieval and exactly one outcome per occurrence", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = Object.assign(
    () => {
      calls += 1;
      throw new Error("Network forbidden");
    },
    { preconnect: original.preconnect }
  );
  try {
    for (const cohort of cohorts) {
      for (const mode of modes) {
        const f = generate(cohort, mode, 7);
        setSystemTime(f.now);
        const first = await replay(f);
        expect(await replay(structuredClone(f))).toEqual(first);
        expect(
          first.stages.eligible +
            Object.values(first.losses).reduce((a, b) => a + b, 0)
        ).toBe(f.rows.length);
        expect(first.stages.merged).toBe(first.ids.length);
        expect(new Set(first.ids).size).toBe(first.ids.length);
        expect(first.metrics.relevantUnseen).toBeNull();
        const next = await replay({ ...f, cursor: first.cursor });
        expect(next.ids.some((id) => first.ids.includes(id))).toBe(false);
        if (mode !== "personalized")
          expect((await compare(f, "mmr")).diff).toEqual([]);
      }
    }
    expect(calls).toBe(0);
  } finally {
    globalThis.fetch = original;
  }
});

test("the control rejects unverified, late, expired, stale and excluded rows before ranking", async () => {
  const f = generate("cold", "latest", 7);
  const row = f.rows[2];
  row.verified = null;
  f.rows[6].discovered = f.now + 1;
  f.rows[8].expires = f.now;
  f.rows[9].observations = [{ at: f.now + 1, likes: 99 }];
  f.rows[10].edition = "holdout";
  f.rows.push({ ...f.rows[12] });
  const result = await replay(f);
  expect(result.losses).toMatchObject({
    unverified: 1,
    late: 1,
    expired: 1,
    "stale-edition": 1,
    "missing-counters": 1,
    hidden: 1,
    feedback: 1,
    duplicate: 1,
  });
  expect(
    result.decisions
      .filter((d) => d.loss && d.loss !== "duplicate")
      .some((d) => result.ids.some((id) => d.key === id + ":r1"))
  ).toBe(false);
});

test("withdrawals dominate reordering and cache misses never recover stale grants", () => {
  const { rows, now } = generate("cold", "latest", 7);
  const row = rows[0];
  const key = revisionKey(row);
  const tombstone = { ...row, withdrawn: true, sequence: 2 };
  const read = (inputs: typeof rows, at = now) =>
    currentWindow([key, key], inputs, at, () => true);
  expect(read([row, row])).toEqual([row]);
  expect(read([])).toEqual([]);
  expect(read([row], now + 600000)).toEqual([]);
  expect(read([{ ...row, revision: "r2" }])).toEqual([]);
  expect(read([tombstone, row])).toEqual([]);
  expect(read([row, tombstone])).toEqual([]);
  expect(read([row, { ...row, revision: "r2" }])).toEqual([]);
  expect(currentWindow([key], [row], now, () => false)).toEqual([]);
  expect(mediaLoss({ ...row, media: { state: "none" } }, now)).toBe("unknown");
  expect(mediaLoss({ ...row, revision: "r2" }, now)).toBe("mismatch");
  expect(reconcile([{ ...row, discovered: now + 1 }], now).size).toBe(0);
});

test("worker outage and malformed permutations take the same deterministic local path", async () => {
  const f = generate("cold", "personalized", 7, "tune", 360);
  setSystemTime(f.now);
  const a = await replay(f);
  const b = await replay({ ...f, ranker: "invalid" });
  expect(a.fallback).toBe("unavailable");
  expect(b.fallback).toBe("invalid");
  expect(a.ids).toEqual(b.ids);
  expect(a.cursor).toEqual(b.cursor);
});

test("only independent current hits contribute, and missing or corrected reactions have no pace", () => {
  const { rows, now } = generate("cold", "latest", 7);
  const hits = retrieve(rows, "fresh", () => 1, 3);
  expect(fuse([hits, hits], "tune", 2)).toEqual(fuse([hits], "tune", 2));
  expect(fuse([hits], "holdout", 2)).toEqual([]);
  expect(retrieve(rows, "fresh", () => 1, 3, AbortSignal.abort())).toEqual([]);
  expect(
    observation({ ...rows[0], observations: [] }, now).likes
  ).toBeUndefined();
  expect(
    observation(
      {
        ...rows[0],
        observations: [
          { at: now, likes: 1 },
          { at: now - 1, likes: 7 },
        ],
      },
      now
    ).pace
  ).toBeNull();
  const sample = { at: now, cost: 1, stories: ["a", "a"] };
  expect(supplyEstimate([sample, sample], now).distinct).toBe(1);
  expect(supplyEstimate([], now).supported).toBe(false);
  expect(supplyEstimate([sample], now + 900000).uncertainty).toBeGreaterThan(
    supplyEstimate([sample], now).uncertainty
  );
});

test("the live matcher abstains on flat sets and reproduces the support cliff", () => {
  expect(densityProbe(1, false, 31).matched).toBe(0);
  expect(densityProbe(1, false, 32).matched).toBe(1);
  expect(densityProbe(29)).toMatchObject({
    matched: 15,
    capped: 14,
    absentAnchor: 0,
    expired: 0,
    omitted: 0,
  });
  expect(densityProbe(30).matched).toBe(0);
  expect(densityProbe(29, true).matched).toBe(14);
  expect(densityProbe(30, true).matched).toBe(13);
  expect(densityProbe(213).matched).toBe(0);
  expect(densityProbe(0).matched).toBe(0);
});

test("frozen mixed-source golden preserves order, per-row losses, pagination and fallback", async () => {
  const f = generate("multi", "personalized", 7, "tune", 14);
  setSystemTime(f.now);
  const result = await replay(f);
  const ids = [
    "mastodon:tune_6",
    "bluesky:tune_10",
    "bluesky:tune_8",
    "bluesky:tune_2",
    "bluesky:tune_13",
  ];
  expect(result.ids).toEqual(ids);
  expect(result.cursor).toEqual(ids);
  expect(result.deferred).toEqual([]);
  expect(result.fallback).toBe("local");
  expect(result.decisions.map((d) => d.loss)).toEqual([
    "language",
    "interest",
    null,
    "hidden",
    "feedback",
    "suppressed",
    null,
    "language",
    null,
    "interest",
    null,
    "pending",
    "interest",
    null,
  ]);
});

test("a provider gap preserves live approvals only until the exact cutoff", () => {
  const { rows, now } = generate("cold", "latest", 7);
  const image = rows[0];
  const text = rows[1];
  const keys = [revisionKey(image), revisionKey(text)];
  for (let minute = 0; minute <= 10; minute += 1) {
    const page = currentWindow(
      keys,
      [image, text],
      now + minute * 60_000,
      () => true
    );
    expect(page).toEqual(minute < 10 ? [image, text] : [text]);
  }
  expect(currentWindow(keys, [image, text], now + 900_000, () => true)).toEqual(
    []
  );
});

test("only supported current semantic matches may add candidates, never for Focused", async () => {
  const f = generate("narrow", "personalized", 7);
  const row = f.rows[1];
  expect(row.source).toBe("mastodon");
  row.topic = "history";
  const segment = {
    edition: f.edition,
    at: f.now,
    rows: 213,
    matches: [revisionKey(row), "mastodon:old:r1"],
  };
  const expanded = await replay({ ...f, semantic: segment });
  expect(expanded.semantic).toMatchObject({ stale: 1, incrementalEligible: 1 });
  expect(
    (await replay({ ...f, cohort: "focused", semantic: segment })).semantic
      .incrementalEligible
  ).toBe(0);
  expect(
    (await replay({ ...f, semantic: { ...segment, at: f.now - 150000 } }))
      .semantic.state
  ).toBe("expired");
  expect(
    (await replay({ ...f, hidden: ["mastodon:" + row.id], semantic: segment }))
      .semantic.incrementalEligible
  ).toBe(0);
  expect(
    (await replay({ ...f, semantic: { ...segment, rows: 31 } })).semantic.state
  ).toBe("sparse");
});

test("review sheets join separately, exclude withheld rows and sample independent overlap", async () => {
  const { blindReview } = await import("./replay-review");
  const f = generate("returning", "personalized", 7, "holdout");
  setSystemTime(f.now);
  const sheet = await blindReview(f, 7);
  expect(sheet).toEqual(await blindReview(f, 7));
  const allowed = new Set((await replay(f)).ranked);
  expect(
    sheet.every(
      (row) => allowed.has(row.join.id) && row.sheet.token === row.join.token
    )
  ).toBe(true);
  expect(sheet.some((row) => row.join.secondReview)).toBe(true);
  expect(
    sheet.every(
      (row) =>
        !("id" in row.sheet) &&
        !("source" in row.sheet) &&
        !("rank" in row.sheet)
    )
  ).toBe(true);
});

test("malformed inventory and future observations cannot change a decision", async () => {
  const f = generate("returning", "personalized", 7);
  setSystemTime(f.now);
  const reference = await replay(f);
  for (const row of f.rows)
    row.observations.push({ at: f.now + 10, likes: 9999 });
  expect(await replay(f)).toEqual(reference);
  expect(fixtureSchema.safeParse({ ...f, version: 2 }).success).toBe(false);
});
