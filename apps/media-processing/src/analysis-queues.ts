import type { Queue } from "bullmq";

type AnalysisQueue = Pick<Queue, "setGlobalConcurrency" | "setGlobalRateLimit">;

export const EXTERNAL_SAFETY_CONCURRENCY = 2;

export async function configureAnalysisQueues(queues: {
  analyze: AnalysisQueue;
  externalSafety: AnalysisQueue;
}): Promise<void> {
  // Limits are stored in Redis and apply across all media-worker replicas.
  await queues.analyze.setGlobalConcurrency(1);
  // Allow overlapping fetches with at most one active inference request per safety job.
  await queues.externalSafety.setGlobalConcurrency(EXTERNAL_SAFETY_CONCURRENCY);
  await queues.externalSafety.setGlobalRateLimit(2, 1000);
}
