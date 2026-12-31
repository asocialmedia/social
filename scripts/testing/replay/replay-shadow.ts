import { setSystemTime } from "bun:test";

import { replay } from "./replay-feed";
import type { ShadowStages } from "./replay-feed";
import { cohorts, generate, modes } from "./replay-fixtures";
import type { Fixture } from "./replay-fixtures";
import { identity, revisionKey } from "./replay-inventory";
import { prepareOrder, readOrder } from "./replay-prepared";

export const integrated = {
  fusion: true,
  intent: true,
  relative: true,
  composition: true,
};
type Decision = Awaited<ReturnType<typeof replay>>;
interface Options {
  signal?: AbortSignal;
  deadlineMs?: number;
  current?: Fixture;
}
type Outcome = "compared" | "partial" | "off" | "shed" | "busy" | "scope";
interface Comparison {
  control: Decision;
  shadow: Decision | null;
  status: Outcome;
  prepared: string[];
  shadowMs: number;
}

let busy = false;
const deadline = new Error("Shadow budget exhausted");
function rowsFor(f: Fixture, result: Decision) {
  return new Map(
    result.decisions.flatMap(({ index, loss }) =>
      loss ? [] : [[identity(f.rows[index]), f.rows[index]] as const]
    )
  );
}

// Always finish control first. Shadow has a separate single-slot admission limit.
export async function runShadow(
  f: Fixture,
  stages: ShadowStages,
  options: Options = {}
): Promise<Comparison> {
  const control = await replay(f);
  const started = performance.now();
  const skip = (status: Outcome): Comparison => ({
    control,
    shadow: null,
    status,
    prepared: [],
    shadowMs: performance.now() - started,
  });
  if (!Object.values(stages).some(Boolean)) return skip("off");
  const current = options.current ?? f;
  if (f.partial || current.partial) return skip("partial");
  if (
    f.cohort !== current.cohort ||
    f.mode !== current.mode ||
    f.edition !== current.edition ||
    current.now < f.now
  )
    return skip("scope");
  if (busy) return skip("busy");
  const limit = options.deadlineMs ?? 100;
  const check = () => {
    if (
      !Number.isFinite(limit) ||
      options.signal?.aborted ||
      performance.now() - started >= limit
    )
      throw deadline;
  };
  busy = true;
  try {
    check();
    const reference = generate(f.cohort, f.mode, 7, "tune");
    const shadow = await replay(f, "control", { stages, reference, check });
    check();
    const index = rowsFor(f, shadow);
    const scope = {
      audience: f.cohort,
      mode: f.mode,
      edition: f.edition,
      profile: 1,
      permission: 1,
      policy: 1,
      experiment: "offline",
      surface: "home" as const,
    };
    const encoded = prepareOrder(
      scope,
      shadow.ids.map((id) => revisionKey(index.get(id)!)),
      f.now
    );
    // A prepared key grants no access. Derive eligibility from the current control.
    const live = current === f ? control : await replay(current);
    const allowed = rowsFor(current, live);
    const prepared: string[] = [];
    let cursor: ReturnType<typeof readOrder>["cursor"] = null;
    do {
      check();
      const page = readOrder({
        encoded,
        scope,
        now: current.now,
        rows: current.rows,
        allowed: (row) => allowed.get(identity(row))?.revision === row.revision,
        cursor,
      });
      if (page.status !== "ok") return skip("scope");
      prepared.push(...page.items.map(identity));
      cursor = page.cursor;
    } while (cursor);
    check();
    return {
      control,
      shadow,
      status: "compared",
      prepared,
      shadowMs: performance.now() - started,
    };
  } catch (error) {
    if (error === deadline) return skip("shed");
    throw error;
  } finally {
    busy = false;
  }
}

export async function compareStages(f: Fixture, deadlineMs = 100) {
  const reports = [];
  const arms: [string, ShadowStages][] = [
    ["parity", { fusion: false }],
    ["intent", { intent: true }],
    ["fusion", { fusion: true }],
    ["relative", { relative: true }],
    ["composition", { composition: true }],
    ["integrated", integrated],
  ];
  for (const [arm, stages] of arms) {
    // Each invocation owns the single shadow slot.
    const { control, shadow, prepared, status, shadowMs } = await runShadow(
      f,
      stages,
      { deadlineMs }
    );
    const candidate =
      arm === "parity" ? await replay(structuredClone(f)) : shadow;
    const equal = (a: unknown, b: unknown) =>
      JSON.stringify(a) === JSON.stringify(b);
    const parity = Boolean(
      candidate &&
      equal(candidate.decisions, control.decisions) &&
      candidate.fallback === control.fallback &&
      equal(candidate.ranked.toSorted(), control.ranked.toSorted()) &&
      (arm === "parity"
        ? equal(control, candidate)
        : equal(candidate.ids, prepared)) &&
      (f.mode === "personalized" || equal(control, candidate))
    );
    reports.push({
      cohort: f.cohort,
      mode: f.mode,
      arm,
      status: arm === "parity" ? "replayed" : status,
      parity,
      shadowMs: arm === "parity" ? null : shadowMs,
      changed: candidate
        ? candidate.ids
            .slice(0, 20)
            .filter((id, index) => id !== control.ids[index]).length
        : null,
      fill: candidate ? candidate.metrics.size - control.metrics.size : null,
      stories: candidate
        ? candidate.metrics.stories - control.metrics.stories
        : null,
      unseen:
        candidate?.metrics.unseen != null && control.metrics.unseen !== null
          ? candidate.metrics.unseen - control.metrics.unseen
          : null,
    });
  }
  return reports;
}
if (import.meta.main) {
  const output = [];
  for (const cohort of cohorts) {
    for (const mode of modes) {
      const f = generate(cohort, mode, 7, "holdout");
      setSystemTime(f.now);
      output.push(...(await compareStages(f)));
    }
  }
  console.log(JSON.stringify(output));
}
