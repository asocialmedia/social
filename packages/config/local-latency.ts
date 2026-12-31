// Opt-in integration timing. Warm the connection pool and serialize requests
// so a single slow operation cannot inflate every concurrent measurement.
export async function measureLatency(
  label: string,
  operation: (index: number) => Promise<void>,
  samples = 24
) {
  const times: number[] = [];
  for (let index = 0; index < samples + 2; index += 1) {
    const start = performance.now();
    // oxlint-disable-next-line no-await-in-loop
    await operation(index);
    if (index >= 2) {
      times.push(performance.now() - start);
    }
  }
  reportLatency(label, times);
}

export function reportLatency(label: string, times: number[]) {
  const samples = times.length;
  times.sort((left, right) => left - right);
  const percentile = (fraction: number) =>
    times[Math.ceil(samples * fraction) - 1]?.toFixed(2);
  console.log(
    `[local latency] ${label} n=${samples} p50=${percentile(0.5)}ms p95=${percentile(0.95)}ms min=${times.at(0)?.toFixed(2)}ms max=${percentile(1)}ms`
  );
}
