import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  cacheRedis,
  externalMediaSafetyInput,
  promotionDecisionKey,
  recordPromotionObservations,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { promotionFeatures, promotionModel } from "@asm/protocols/discovery";

import { evaluateClef } from "../../analyze/classification/clef";
import { classifyPromotions } from "../../analyze/classification/promotion";
import { withAnalysisLane } from "../../analyze/state/analysis-context";
import { mediaLogger } from "../../observability/log";
import { workerEnv } from "../../runtime/env";
import { downloadImage } from "./external-media-safety";

async function evaluate(post: ExternalPost) {
  const paths: string[] = [];
  const source = post.media.map((item) => item.thumbnailUrl ?? item.url);
  if (post.externalLink?.thumbnailUrl) {
    source.push(post.externalLink.thumbnailUrl);
  }
  const directory = await mkdtemp(path.join(tmpdir(), "asm-intent-"));
  try {
    if (source.length) {
      const { key } = externalMediaSafetyInput(post);
      const verdict = await cacheRedis.get(key);
      if (verdict !== "safe" && verdict !== "safe-promotion") {
        return null;
      }
      const file = path.join(directory, "preview.jpg");
      await downloadImage(source[0], file);
      paths.push(file);
    }
    const decision = await withAnalysisLane(true, () =>
      evaluateClef({
        scope: "promotion",
        source: "external",
        imagePaths: paths,
        text: post.text
          .replaceAll(/https?:\/\/\S+|@[\w.-]+/giu, " ")
          .slice(0, 2048),
      })
    );
    return promotionModel(decision.probabilities);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// One bounded background batch across replicas. The classifier's daily budget,
// external opt-in and separate background quota all still apply.
export async function observeInventory(posts: readonly ExternalPost[]) {
  if (!posts.length) {
    return;
  }
  const unique = posts
    .filter((post) => !post.replyTo && !post.replyRoot && !post.quote)
    .slice(0, 200);
  if (!unique.length) {
    return;
  }
  const claim = await cacheRedis.set(
    "promotion:v1:inventory-lock",
    "1",
    "EX",
    25,
    "NX"
  );
  if (!claim) {
    return;
  }
  const batch = cacheRedis.pipeline();
  for (const post of unique) {
    const key = promotionDecisionKey(post);
    batch.set(`promotion:v1:seen:${key}`, "1", "EX", 180, "NX");
  }
  const claimed = await batch.exec();
  const fresh = unique.filter((_, index) => claimed?.[index]?.[1] === "OK");
  const evidence = await classifyPromotions(fresh);
  await recordPromotionObservations(
    fresh.map((post) => ({
      post,
      model: null,
      evidence: evidence.get(post),
    }))
  );
  if (!workerEnv.CLEF_ENABLED || !workerEnv.EXTERNAL_CLEF_ENABLED) {
    return;
  }
  const candidates = unique
    .flatMap((post) => {
      const features = promotionFeatures(post.text, post.externalLink?.url);
      if (features.protected) {
        return [];
      }
      const priority =
        Number(features.affiliate) * 4 +
        Number(features.solicitation) * 3 +
        Number(features.deal) * 2 +
        Number(features.storefront);
      if (!priority && !post.media.length && !post.externalLink) {
        return [];
      }
      return [{ post, priority }];
    })
    .toSorted((a, b) => b.priority - a.priority);
  let runs = 0;
  for (const { post } of candidates.slice(0, 10)) {
    if (runs >= 2) {
      break;
    }
    const key = `promotion:v1:inference:${createHash("sha256")
      .update(post.id)
      .update(post.revision ?? post.text)
      .digest("hex")}`;
    // oxlint-disable-next-line no-await-in-loop -- stop admitting work after the second classification.
    if (!(await cacheRedis.set(key, "1", "EX", 120, "NX"))) {
      continue;
    }
    runs += 1;
    try {
      // oxlint-disable-next-line no-await-in-loop -- keep inference sequential.
      const model = await evaluate(post);
      if (!model) {
        // oxlint-disable-next-line no-await-in-loop -- retry only after safety has published its verdict.
        await cacheRedis.del(key);
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- publish before advancing the admission window.
      await recordPromotionObservations([{ post, model }]);
    } catch {
      mediaLogger.warn(
        { source: "bluesky" },
        "Promotion inference unavailable; keeping uncertain posts eligible"
      );
      break;
    }
  }
}
