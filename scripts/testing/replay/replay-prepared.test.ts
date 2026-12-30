import { expect, test } from "bun:test";

import { generate } from "./replay-fixtures";
import { identity, revisionKey } from "./replay-inventory";
import {
  prepareOrder,
  readOrder,
  PreparationPool,
  replayOutage,
} from "./replay-prepared";

const fixture = generate("multi", "personalized", 7, "holdout");
const { rows, now } = fixture;
const scope = {
  audience: "reader",
  mode: fixture.mode,
  edition: fixture.edition,
  profile: 1,
  permission: 1,
  policy: 1,
  experiment: "control",
  surface: "home",
} as const;
const order = rows.map(revisionKey);
const page = prepareOrder(scope, order, now);
const read = (overrides: Partial<Parameters<typeof readOrder>[0]> = {}) =>
  readOrder({
    encoded: page,
    scope,
    now,
    rows,
    allowed: () => true,
    ...overrides,
  });

test("corrupt, wrong owner, rotated or expired orders cannot release a single card", () => {
  for (const encoded of [
    null,
    "{",
    "null",
    "{}",
    page + "x",
    "x".repeat(131073),
    page.replace("holdout_0", "holdout_1"),
  ]) {
    expect(read({ encoded }).items).toEqual([]);
  }
  for (const change of [
    { audience: "other" },
    { profile: 2 },
    { permission: 2 },
    { experiment: "new" },
    { policy: 2 },
    { surface: "explore" as const },
    { mode: "latest" as const },
    { edition: "tune" as const },
  ]) {
    expect(read({ scope: { ...scope, ...change } }).status).toBe("scope");
  }
  expect(read({ now: now - 1 }).status).toBe("expired");
  expect(read({ now: now + 900000 }).status).toBe("expired");
});

test("skip missing slots, changed media and tombstones, then fill from later slots once", () => {
  const altered = [
    ...rows.slice(1),
    { ...rows[1], sequence: 2, withdrawn: true },
    { ...rows[2], sequence: 2, revision: "r2" },
  ];
  const first = read({
    rows: altered,
    allowed: (row) => row.id !== rows[3].id,
  });
  expect(first.items).toHaveLength(20);
  expect(first.items[0].id).toBe(rows[4].id);
  expect(first.items.map(identity)).not.toContain(identity(rows[11]));
  expect(first.items.map(identity)).not.toContain(identity(rows[22]));
  expect(first.cursor).toBeTruthy();
  const second = read({ cursor: first.cursor });
  expect(second.items).toHaveLength(20);
  expect(new Set([...first.items, ...second.items].map(identity)).size).toBe(
    40
  );
  expect(
    read({
      cursor: first.cursor,
      encoded: prepareOrder(scope, order.toReversed(), now),
    }).status
  ).toBe("cursor");
  expect(read({ cursor: { ...first.cursor!, offset: -1 } }).status).toBe(
    "cursor"
  );
  expect(
    read({ now: now + 600000 }).items.some((row) => row.format === "image")
  ).toBe(false);
});

test("no observation or continuation can revive a restriction", () => {
  const refused = read({ allowed: () => false });
  expect(refused.items).toEqual([]);
  expect(refused.cursor).toBeNull();
  expect(read({ rows: [] }).items).toEqual([]);
  expect(
    read({ rows: rows.map((row) => ({ ...row, edition: "other" })) }).items
  ).toEqual([]);
  const repeated = read({
    encoded: prepareOrder(scope, [order[1], ...order, order[1]], now),
  });
  expect(
    repeated.items.map(identity).filter((key) => key === identity(rows[1]))
  ).toHaveLength(1);
});

test("shared work is bounded and invalidation fences late completions", async () => {
  const pool = new PreparationPool(1, 1);
  const pending = Promise.withResolvers<string>();
  let started = 0;
  const worker = () => {
    started += 1;
    return pending.promise;
  };
  const other = { ...scope, permission: 2 };
  const a = pool.prepare(scope, worker);
  const b = pool.prepare(scope, worker);
  expect(await pool.prepare(other, worker)).toBe("busy");
  pool.invalidate();
  pending.resolve(page);
  expect(await Promise.all([a, b])).toEqual(["discarded", "discarded"]);
  expect(started).toBe(1);
  expect(pool.get(scope)).toBeNull();
  expect(await pool.prepare(scope, async () => page)).toBe("stored");
  expect(
    await pool.prepare(other, async () => prepareOrder(other, order, now))
  ).toBe("stored");
  expect(pool.get(scope)).toBeNull();
  expect(pool.get(other)).toBeTruthy();
  expect(
    await pool.prepare(scope, () => Promise.reject(new Error("offline")))
  ).toBe("failed");
});

test("ten minutes of source silence cannot extend permission or review", () => {
  const summary = replayOutage();
  expect(summary.samples).toBe(61);
  expect(summary.invalid).toBe(0);
  expect(summary.expiredMedia).toBe(0);
  expect(summary.duplicateIds).toBe(0);
  expect(summary.withheld).toBeGreaterThan(0);
  expect(summary.recovered).toBe(true);
});

test("reject an ambiguous order before another version can reappear on a later page", () => {
  expect(() =>
    prepareOrder(
      scope,
      [...order, revisionKey({ ...rows[1], revision: "r2" })],
      now
    )
  ).toThrow("Multiple revisions");
});

test("deny wrong-scope and malformed late fills even if they come from a shared builder", async () => {
  const pool = new PreparationPool(1, 2);
  expect(
    await pool.prepare({ ...scope, permission: 2 }, async () => page)
  ).toBe("discarded");
  expect(await pool.prepare(scope, async () => "{")).toBe("discarded");
  expect(pool.get(scope)).toBeNull();
  expect(() => new PreparationPool(0, 10)).toThrow();
});
