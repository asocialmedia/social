import type { Queue } from "bullmq";

type AnalysisQueue = Pick<Queue, "setGlobalConcurrency" | "setGlobalRateLimit">;

export const EXTERNAL_SAFETY_CONCURRENCY = 6;

export async function scheduleSafety(queue: AnalysisQueue, capacity: number) {
  const budget =
    Number.isInteger(capacity) && capacity > 0
      ? Math.min(EXTERNAL_SAFETY_CONCURRENCY, capacity * 2)
      : 1;
  await queue.setGlobalConcurrency(budget);
  await queue.setGlobalRateLimit(budget, 1000);
  return budget;
}

export async function configureAnalysisQueues(queues: {
  analyze: AnalysisQueue;
  externalSafety: AnalysisQueue;
}): Promise<void> {
  // Limits are stored in Redis and apply across all media-worker replicas.
  await queues.analyze.setGlobalConcurrency(1);
  await scheduleSafety(queues.externalSafety, 1);
}
