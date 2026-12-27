import { claimWorldPromotions, recordPromotionObservations } from "@asm/db";

import { classifyPromotions } from "../../analyze/classification/promotion";
import { workerEnv } from "../../runtime/env";

export async function processWorldPromotions() {
  if (
    !workerEnv.CLASSIFY_ENABLED ||
    !workerEnv.CLASSIFIER_URL ||
    !workerEnv.CLASSIFIER_API_TOKEN
  ) {
    return;
  }
  const jobs = await claimWorldPromotions();
  if (!jobs.length) {
    return;
  }
  const batch = await classifyPromotions(jobs.map(({ post }) => post));
  const complete = jobs.flatMap(({ post, ack }) => {
    const evidence = batch.get(post);
    return evidence ? [{ post, ack, model: null, evidence }] : [];
  });
  await recordPromotionObservations(complete);
  await Promise.all(complete.map(({ ack }) => ack()));
}
