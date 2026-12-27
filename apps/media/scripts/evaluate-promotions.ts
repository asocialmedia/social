import { PROMOTION_EVIDENCE, promotionEvidenceSuppresses } from "@asm/db";
import {
  assessPromotion,
  isFeedPromotion,
  promotionFeatures,
  promotionModel,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { classificationReport } from "../src/analyze/embedding/evaluation";

// Replay reviewed examples locally without uploading content or logging post IDs.
const row = z.object({
  reviewed: z.literal(true),
  label: z.enum(["ordinary", "promotion"]),
  source: z.enum(["asm", "bluesky", "world"]),
  title: z.string().max(2048).optional(),
  evidence: z.enum(PROMOTION_EVIDENCE).optional(),
  language: z.string().regex(/^[a-z]{2,3}$/),
  text: z.string().max(8192),
  url: z.string().max(4096).optional(),
  ocr: z.string().max(8192).optional(),
  image: z.boolean().default(false),
  scores: z.unknown().optional(),
});
const [file] = process.argv.slice(2);
if (!file) {
  throw new Error(
    "Usage: bun apps/media/scripts/evaluate-promotions.ts reviewed.json"
  );
}
const rows = z
  .array(row)
  .min(2)
  .max(50_000)
  .parse(await Bun.file(file).json());
if (new Set(rows.map((item) => item.label)).size !== 2) {
  throw new Error("Include both ordinary posts and promotions");
}
const report = classificationReport(
  rows.map((item) => {
    const model = promotionModel(item.scores);
    if (item.scores !== undefined && !model) {
      throw new Error("Invalid model scores");
    }
    const features = promotionFeatures(item.text, item.url, item.image);
    const post = {
      text: item.text,
      externalLink: { url: item.url, title: item.title },
      media: [{ ocrText: item.ocr }],
    };
    return {
      category: [
        item.source,
        item.language,
        item.image ? "image" : "text",
      ].join("/"),
      expectedExplicit: item.label === "promotion",
      predictedExplicit:
        isFeedPromotion(post) ||
        promotionEvidenceSuppresses(item.evidence, features, model) ||
        assessPromotion(features, model) === "suppress",
    };
  })
);
const { truePositive, falsePositive, falseNegative } = report.overall;
const detected = truePositive + falsePositive;
console.log(
  JSON.stringify(
    {
      ...report,
      reviewedPreviews: rows.filter(
        (item) => item.evidence === "merchant_preview"
      ).length,
      precision: detected ? truePositive / detected : null,
      recall: truePositive / (truePositive + falseNegative),
    },
    null,
    2
  )
);
if (falsePositive || !truePositive) {
  process.exitCode = 1;
}
