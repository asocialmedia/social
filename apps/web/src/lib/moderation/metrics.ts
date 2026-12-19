import { metrics } from "@opentelemetry/api";

const meter = metrics.getMeter("asm-web");
const reports = meter.createCounter("asm.safety.submissions");
const failures = meter.createCounter("asm.safety.enforcement.failures");
const latency = meter.createHistogram("asm.safety.review.duration", {
  unit: "s",
});

export function countReport(status: number) {
  let outcome = "rejected";
  if (status === 201) {
    outcome = "accepted";
  }
  if (status === 200) {
    outcome = "duplicate";
  }
  reports.add(1, { outcome });
}
export function countFailure() {
  failures.add(1);
}
export function recordReviewTime(stage: "review" | "appeal", since: Date) {
  latency.record(Math.max(0, Date.now() - since.getTime()) / 1000, { stage });
}
