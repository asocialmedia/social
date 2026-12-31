import { afterEach, expect, setSystemTime, test } from "bun:test";

import { replay } from "./replay-feed";
import { generate, modes } from "./replay-fixtures";
import { compareStages, runShadow, integrated } from "./replay-shadow";
afterEach(() => setSystemTime());

test("disabled and shed work never scores a challenger or alters the control", async () => {
  const f = generate("returning", "personalized", 7, "holdout");
  setSystemTime(f.now);
  const original = await replay(f);
  const disabled = await runShadow(f, {});
  expect(disabled.control).toEqual(original);
  expect(disabled.status).toBe("off");
  expect(disabled.shadow).toBeNull();
  for (const options of [{ deadlineMs: 0 }, { signal: AbortSignal.abort() }]) {
    const result = await runShadow(f, integrated, options);
    expect(result.status).toBe("shed");
    expect(result.control).toEqual(original);
    expect(result.shadow).toBeNull();
  }
});

test("integrated stages never change hard decisions, revoke exclusions or reorder chronological feeds", async () => {
  for (const mode of modes) {
    const f = generate("returning", mode, 7, "holdout");
    setSystemTime(f.now);
    const before = structuredClone(f);
    const { control, shadow, prepared } = await runShadow(f, integrated, {
      deadlineMs: 30000,
    });
    expect(shadow?.decisions).toEqual(control.decisions);
    expect(shadow?.fallback).toEqual(control.fallback);
    expect(new Set(shadow?.ranked)).toEqual(new Set(control.ranked));
    expect(shadow?.ids).toEqual(prepared);
    if (mode !== "personalized") expect(shadow).toEqual(control);
    expect(f).toEqual(before);
  }
});

test("ablation results stay deterministic and partial snapshots cannot publish a shadow", async () => {
  const f = generate("multi", "personalized", 7, "holdout");
  setSystemTime(f.now);
  const first = await compareStages(f, 30000);
  const second = await compareStages(f, 30000);
  expect(first.map((item) => item.changed)).toEqual(
    second.map((item) => item.changed)
  );
  expect(first.every((item) => item.parity)).toBe(true);
  expect(first.some((item) => (item.changed ?? 0) > 0)).toBe(true);
  expect((await runShadow({ ...f, partial: true }, integrated)).status).toBe(
    "partial"
  );
});

test("the same prepared order cannot reuse yesterday's permission or a withdrawn revision", async () => {
  const f = generate("multi", "personalized", 7, "holdout");
  setSystemTime(f.now);
  const first = await runShadow(f, integrated, { deadlineMs: 30000 });
  const revoked = first.shadow!.ids[0];
  const resumed = await runShadow(f, integrated, {
    deadlineMs: 30000,
    current: { ...f, hidden: [...f.hidden, revoked] },
  });
  expect(resumed.prepared).not.toContain(revoked);
  expect(resumed.control).toEqual(first.control);
  expect(resumed.shadow).toEqual(first.shadow);
});

test("a concurrent shadow yields to the in-flight slot and a fresh control still returns", async () => {
  const f = generate("returning", "personalized", 7, "holdout");
  setSystemTime(f.now);
  const pair = await Promise.all([
    runShadow(f, integrated, { deadlineMs: 30000 }),
    runShadow(f, integrated, { deadlineMs: 30000 }),
  ]);
  expect(pair.map((result) => result.status).toSorted()).toEqual([
    "busy",
    "compared",
  ]);
  expect(pair[0].control).toEqual(pair[1].control);
  expect(pair.find((result) => result.shadow)?.shadow?.effective).toBe(
    "shadow"
  );
});
test("invalidated scopes fail closed", async () => {
  const f = generate("multi", "personalized", 7, "holdout");
  setSystemTime(f.now);
  const result = await runShadow(f, integrated, {
    current: { ...f, cohort: "cold" },
  });
  expect(result.status).toBe("scope");
  expect(result.prepared).toEqual([]);
});
