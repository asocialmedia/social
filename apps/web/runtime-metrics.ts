import { monitorEventLoopDelay, PerformanceObserver } from "node:perf_hooks";
import { getHeapStatistics } from "node:v8";

export function startRuntimeMetrics() {
  const lag = monitorEventLoopDelay({ resolution: 50 });
  lag.enable();
  let gcMs = 0;
  let maxGcMs = 0;
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      gcMs += entry.duration;
      maxGcMs = Math.max(maxGcMs, entry.duration);
    }
  });
  observer.observe({ entryTypes: ["gc"] });
  setInterval(() => {
    console.info({
      event: "web-runtime",
      ...process.memoryUsage(),
      heapLimit: getHeapStatistics().heap_size_limit,
      timers: process
        .getActiveResourcesInfo()
        .filter((name) => name === "Timeout").length,
      gcMs: Math.round(gcMs),
      maxGcMs: Math.round(maxGcMs),
      maxLagMs: Math.round(lag.max / 1e6),
      p99LagMs: Math.round(lag.percentile(99) / 1e6),
    });
    gcMs = 0;
    maxGcMs = 0;
    lag.reset();
  }, 30_000).unref();
}
