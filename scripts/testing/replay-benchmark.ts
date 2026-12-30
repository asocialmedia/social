import { setSystemTime } from "bun:test";

import { compare, policies, replay } from "./replay-feed";
import { cohorts, generate } from "./replay-fixtures";

const fixtures = cohorts.map((cohort) =>
  generate(cohort, "personalized", 7, "holdout")
);
setSystemTime(fixtures[0].now);
const results = [];
for (const policy of policies) {
  const pairs = await Promise.all(fixtures.map((f) => compare(f, policy)));
  const samples = [];
  const start = process.cpuUsage();
  for (let repeat = 0; repeat < 10; repeat += 1) {
    for (const f of fixtures) {
      const at = performance.now();
      await replay(f, policy);
      samples.push(performance.now() - at);
    }
  }
  const { system, user } = process.cpuUsage(start);
  const times = samples.toSorted((a, b) => a - b);
  results.push({
    policy,
    contexts: pairs.length,
    runs: times.length,
    cpuMs: (system + user) / 1000,
    rssBytes: process.memoryUsage().rss,
    p50Ms: times[Math.ceil(times.length * 0.5) - 1],
    p95Ms: times[Math.ceil(times.length * 0.95) - 1],
    pairs: pairs.map(({ control, variant, diff }) => ({
      cohort: control.cohort,
      control: control.metrics,
      variant: variant.metrics,
      changed: diff.length,
      storyDelta: variant.metrics.stories - control.metrics.stories,
      fillDelta: variant.metrics.size - control.metrics.size,
    })),
  });
}
console.log(JSON.stringify(results, null, 2));
