import { PROMOTION_EVIDENCE, promotionCard } from "@asm/db";
import type { PromotionCandidate, PromotionEvidence } from "@asm/db";
import { promotionFeatures } from "@asm/protocols/discovery";
import { z } from "zod";

import { mediaLogger, withSpan } from "../../observability/log";
import { workerEnv } from "../../runtime/env";
import { resolveClassifierEndpoint } from "./classifier-endpoint";

const schema = z.strictObject({
  version: z.literal(1),
  items: z
    .array(
      z.strictObject({
        key: z.number().int().min(0).max(31),
        evidence: z.enum(PROMOTION_EVIDENCE),
      })
    )
    .min(1)
    .max(32),
});

export function parsePromotionResults(value: unknown, count: number) {
  const { items } = schema.parse(value);
  const seen = new Set(items.map((item) => item.key));
  if (
    items.length !== count ||
    seen.size !== count ||
    items.some(({ key }) => key >= count)
  ) {
    throw new Error("Invalid promotion batch coverage");
  }
  return items;
}

// The service needs public authored copy and a corroborating card, never a URL,
// a user profile or persistent ID. Redact before truncating either string.
const destination =
  /(?:\/\/|www\.|@|\?[^ ]*=|[\p{L}\p{N}\p{M}][.。](?:\p{L}{2,63}|xn--[a-z0-9-]{1,59})(?![\p{L}\p{N}\p{M}-])|(?:\d{1,3}\.){3}\d{1,3}|\[[\da-f:]*:[\da-f:]+\])/iu;

function copy(value: string, limit: number) {
  return value
    .normalize("NFKC")
    .replaceAll(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .replaceAll(/\S+/gu, (word) => (destination.test(word) ? "" : word))
    .replaceAll(/\+?\d[\d ()-]{6,}\d/gu, " ")
    .replaceAll(/ +/gu, " ")
    .trim()
    .slice(0, limit)
    .toWellFormed();
}

export function promotionInput(post: PromotionCandidate) {
  const preview = promotionCard(post);
  if (!preview) {
    return null;
  }
  const authored = post.text ?? post.content ?? "";
  const text = copy(authored, 2048);
  const card = copy(preview.card, 256);
  if (!text || !card) {
    return null;
  }
  return {
    text,
    card,
    commentary: promotionFeatures(authored, preview.url).protected,
  };
}

export async function classifyPromotions(posts: readonly PromotionCandidate[]) {
  const result = new Map<PromotionCandidate, PromotionEvidence>();
  const base = workerEnv.CLASSIFIER_URL;
  const token = workerEnv.CLASSIFIER_API_TOKEN;
  if (!base || !token) {
    return result;
  }
  const candidates = posts.slice(0, 200).flatMap((post) => {
    const input = promotionInput(post);
    return input ? [{ post, input }] : [];
  });
  // 16 rows fit under 128 KiB even with three-byte UTF-8 code units.
  for (let i = 0; i < candidates.length; i += 16) {
    const chunk = candidates.slice(i, i + 16);
    const items = chunk.map(({ input }, key) => ({ key, ...input }));
    try {
      // oxlint-disable-next-line no-await-in-loop -- keep image moderation capacity available.
      const assessments = await withSpan(
        "promotion.batch",
        async () => {
          const response = await fetch(
            resolveClassifierEndpoint(base, "/v1/promotion/batch"),
            {
              method: "POST",
              redirect: "error",
              signal: AbortSignal.timeout(1200),
              headers: {
                authorization: `Bearer ${token}`,
                "content-type": "application/json",
              },
              body: JSON.stringify({ version: 1, items }),
            }
          );
          const length = Number(response.headers.get("content-length"));
          if (
            !response.ok ||
            length < 1 ||
            length > 16_384 ||
            !Number.isInteger(length)
          ) {
            await response.body?.cancel();
            throw new Error("Invalid promotion response");
          }
          return parsePromotionResults(await response.json(), items.length);
        },
        { "promotion.items": items.length }
      );
      for (const { key, evidence } of assessments) {
        result.set(chunk[key].post, evidence);
      }
    } catch {
      mediaLogger.warn(
        { count: items.length },
        "Promotion worker unavailable, preserving current decisions"
      );
      break;
    }
  }
  return result;
}
