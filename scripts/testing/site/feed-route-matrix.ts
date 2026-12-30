import { z } from "zod";

import { siteRouteInventory } from "./site-route-inventory";

const metric = z.number().nonnegative().optional();
const measurements = z.strictObject({
  ttfbMs: metric,
  totalMs: metric,
  decodedBytes: metric,
  firstDrawMs: metric,
  usefulMs: metric,
  interactiveMs: metric,
  droppedFrames: metric,
  cpuMs: metric,
  memoryBytes: metric,
});
const observation = measurements
  .extend({
    platform: z.enum(["web", "mobile"]),
    route: z.string().max(240),
    phase: z.enum(["before", "after"]),
    scenario: z.enum([
      "direct",
      "success",
      "unavailable",
      "expired",
      "denied",
      "missing-input",
      "deep-link",
      "return",
    ]),
    viewer: z.enum(["guest", "signed-in"]),
    cache: z.enum(["cold", "warm", "unknown"]),
    network: z.enum(["normal", "constrained", "unknown"]),
    probe: z.enum(["document", "browser", "device"]),
    result: z.enum([
      "html",
      "redirect",
      "content",
      "fallback",
      "not-found",
      "denied",
      "unavailable",
      "failure",
    ]),
  })
  .refine((row) => {
    if ((row.platform === "mobile") !== (row.probe === "device")) return false;
    if (
      row.probe === "document" &&
      (row.result === "content" || row.result === "fallback")
    )
      return false;
    if (row.probe !== "document" && row.result === "html") return false;
    return (
      row.result === "content" ||
      (row.usefulMs === undefined && row.interactiveMs === undefined)
    );
  });
type Observation = z.infer<typeof observation>;
type Metric = keyof z.infer<typeof measurements>;

function caseEvidence(cases: string[], rows: Observation[]) {
  const evidence = {
    attempted: [] as string[],
    unmeasured: [] as string[],
    documentOnly: [] as string[],
    fallbackOnly: [] as string[],
    content: [] as string[],
    other: [] as string[],
  };
  for (const scenario of cases) {
    const attempts = rows.filter((row) => row.scenario === scenario);
    if (!attempts.length) {
      evidence.unmeasured.push(scenario);
      continue;
    }
    evidence.attempted.push(scenario);
    if (attempts.every((row) => row.probe === "document")) {
      evidence.documentOnly.push(scenario);
    } else if (attempts.every((row) => row.result === "fallback")) {
      evidence.fallbackOnly.push(scenario);
    } else if (
      ["direct", "deep-link", "return", "success"].includes(scenario) &&
      attempts.some((row) => row.result === "content")
    ) {
      evidence.content.push(scenario);
    } else {
      evidence.other.push(scenario);
    }
  }
  return evidence;
}

function summarize(rows: Observation[]) {
  if (!rows.length) return null;
  const groups = Map.groupBy(rows, (row) =>
    [row.scenario, row.viewer, row.cache, row.network, row.probe].join(":")
  );
  return Array.from(groups.values(), (group) => {
    const first = group[0];
    if (!first) throw new Error("Empty observation group");
    const { scenario, viewer, cache, network, probe } = first;
    const outcomes: Partial<Record<Observation["result"], number>> = {};
    for (const { result } of group)
      outcomes[result] = (outcomes[result] ?? 0) + 1;
    const metrics: Partial<
      Record<Metric, { n: number; p50: number; p95: number }>
    > = {};
    for (const key of measurements.keyof().options) {
      const values = group
        .map((row) => row[key])
        .filter((value) => value !== undefined)
        .sort((a, b) => a - b);
      const n = values.length;
      const p50 = values[Math.ceil(n * 0.5) - 1];
      const p95 = values[Math.ceil(n * 0.95) - 1];
      if (p50 !== undefined && p95 !== undefined)
        metrics[key] = { n, p50, p95 };
    }
    return {
      scenario,
      viewer,
      cache,
      network,
      probe,
      attempts: group.length,
      outcomes,
      metrics,
    };
  });
}

export async function routeMatrix(input: unknown = []) {
  const parsed = z.array(observation).max(100_000).safeParse(input);
  if (!parsed.success) throw new Error("Invalid route observations");
  const groups = Map.groupBy(parsed.data, (row) =>
    [row.platform, row.route].join(":")
  );
  const web = await siteRouteInventory(".");
  const entries = web.map(({ route, file }) => ({
    platform: "web",
    route,
    file,
  }));
  const root = "apps/mobile/src/app";
  for await (const file of new Bun.Glob("**/*.tsx").scan({
    cwd: root,
    onlyFiles: true,
  })) {
    if (/(?:^|\/)(?:_layout|\+native-intent)\.|\.(?:test|spec)\./u.test(file))
      continue;
    const segments = file
      .replace(/\.tsx$/u, "")
      .split("/")
      .filter((part) => !/^\(.+\)$/u.test(part));
    if (segments.at(-1) === "index") segments.pop();
    entries.push({
      platform: "mobile",
      route: "/" + segments.join("/"),
      file: root + "/" + file,
    });
  }
  const matrix = entries
    .toSorted((a, b) => a.file.localeCompare(b.file))
    .map((entry) => {
      const dynamic = entry.route.includes("[");
      const needsUri =
        entry.platform === "web" &&
        ["/network/bluesky", "/network/mastodon"].includes(entry.route);
      const cases =
        dynamic || needsUri
          ? ["success", "unavailable", "denied", "expired"]
          : ["direct"];
      if (needsUri) cases.push("missing-input");
      cases.push("deep-link", "return");
      const key = [entry.platform, entry.route].join(":");
      const rows = groups.get(key) ?? [];
      groups.delete(key);
      if (rows.some((row) => !cases.includes(row.scenario)))
        throw new Error("Unsupported route scenario");
      const before = rows.filter((row) => row.phase === "before");
      const after = rows.filter((row) => row.phase === "after");
      return {
        ...entry,
        dynamic,
        cases,
        before: summarize(before),
        after: summarize(after),
        evidence: {
          before: caseEvidence(cases, before),
          after: caseEvidence(cases, after),
        },
        status: rows.length ? "sampled" : "unmeasured",
      };
    });
  if (groups.size) throw new Error("Expected router templates only");
  return matrix;
}

if (import.meta.main) {
  const path = Bun.argv[2];
  const samples: unknown = path ? await Bun.file(path).json() : [];
  console.log(JSON.stringify(await routeMatrix(samples), null, 2));
}
