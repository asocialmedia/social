import { createHash } from "node:crypto";

import {
  and,
  communityVisibilityWhere,
  PROMOTION_EVIDENCE,
  promotionDecisionKey,
  promotionCard,
  prisma,
  redis,
  indexPostEmbedding,
  recordSharedTopicRelations,
  NATIVE_CLASSIFICATION_SECONDS,
  recordPromotionObservations,
} from "@asm/db";
import type { PromotionEvidence } from "@asm/db";
import { promotionModel } from "@asm/protocols/discovery";
import { z } from "zod";

import {
  clefSafetyVerdict,
  CLEF_POLICY_VERSION,
  ClefDeferredError,
  evaluateClef,
} from "../../analyze/classification/clef";
import { classifyPromotions } from "../../analyze/classification/promotion";
import { EmbeddingDeferredError } from "../../analyze/embedding/deferred";
import {
  generateTextEmbedding,
  embeddingModelId,
} from "../../analyze/embedding/embedding";
import { embeddingInputFingerprint } from "../../analyze/embedding/fingerprint";
import { SEMANTIC_CLASSIFICATION_VERSION } from "../../analyze/state/semantic-version";
import { mediaLogger } from "../../observability/log";
import { workerEnv } from "../../runtime/env";

export function postAnalysisFingerprint(content: string): string {
  return createHash("sha256")
    .update(CLEF_POLICY_VERSION)
    .update("intent-v1")
    .update(SEMANTIC_CLASSIFICATION_VERSION)
    .update(embeddingModelId())
    .update(content)
    .digest("hex");
}

export async function processPostAnalyze({
  postId,
}: {
  postId: string;
}): Promise<void> {
  if (!workerEnv.CLASSIFY_ENABLED) {
    return;
  }
  const lockKey = `lock:post-aggregate:${postId}`;
  const owner = crypto.randomUUID();
  if ((await redis.set(lockKey, owner, "EX", 300, "NX")) !== "OK") {
    throw new ClefDeferredError(
      "Post aggregation is busy",
      Date.now() + 15_000
    );
  }
  try {
    const post = await prisma.orm.public.Posts.select(
      "id",
      "userId",
      "embeddingModel",
      "embeddingFingerprint",
      "embedding",
      "embeds",
      "content",
      "moderated",
      "semanticTags"
    )
      .include("postMedias", (media) =>
        media.select("id", "semantics", "semanticTags", "ocrText", "transcript")
      )
      .include("postToTags", (postTag) =>
        postTag.include("tag", (tag) => tag.select("name"))
      )
      .where({ id: postId })
      .first();
    if (!post || post.moderated) {
      return;
    }
    const fingerprint = postAnalysisFingerprint(post.content);
    const markerKey = `media:clef:post:${postId}`;
    const complete = (await redis.get(markerKey)) === fingerprint;
    if (!post.content.trim() && !post.postMedias.length) {
      await redis.set(
        markerKey,
        fingerprint,
        "EX",
        NATIVE_CLASSIFICATION_SECONDS
      );
      return;
    }
    let classificationError: unknown = null;
    let decision: Awaited<ReturnType<typeof evaluateClef>> | null = null;
    if (post.content.trim() && !complete) {
      try {
        decision = await evaluateClef({ text: post.content });
      } catch (error) {
        classificationError = error;
      }
    }
    const tags = [
      ...new Set([
        ...(complete || classificationError ? (post.semanticTags ?? []) : []),
        ...(decision?.tags ?? []),
        ...post.postToTags.flatMap((item) =>
          item.tag ? [item.tag.name.toLowerCase()] : []
        ),
        ...post.postMedias.flatMap((media) => media.semanticTags ?? []),
      ]),
    ];
    const text = [
      post.content,
      tags.join(" "),
      ...post.postMedias.flatMap((media) => [media.ocrText, media.transcript]),
    ]
      .filter(Boolean)
      .join("\n");
    await recordSharedTopicRelations(tags, `post:${postId}`);
    const embeddingFingerprint = embeddingInputFingerprint(
      embeddingModelId(),
      text
    );
    const reuseEmbedding =
      post.embeddingFingerprint === embeddingFingerprint &&
      post.embeddingModel === embeddingModelId() &&
      Boolean(post.embedding?.length);
    let embeddingError: unknown = null;
    const embedding = reuseEmbedding
      ? [...(post.embedding ?? [])]
      : await generateTextEmbedding(text).catch((error: unknown) => {
          embeddingError = error;
          return [];
        });
    // A user edit during inference wins. A fresh queued job will evaluate it.
    const updated = await prisma.orm.public.Posts.where((item) =>
      and(item.id.eq(postId), item.content.eq(post.content))
    ).updateAndCount({
      ...(decision && clefSafetyVerdict(decision).explicit
        ? { explicitContent: true }
        : {}),
      ...(embedding.length
        ? {
            embedding,
            embeddingFingerprint,
            embeddingModel: embeddingModelId(),
          }
        : {}),
      semanticTags: tags,
    });
    if (updated > 0 && embedding.length) {
      await indexPostEmbedding(
        postId,
        embeddingModelId(),
        embedding,
        Date.now()
      );
    }
    // Classification is complete independently of embedding availability.
    if (updated > 0 && !classificationError) {
      await redis.set(
        markerKey,
        fingerprint,
        "EX",
        NATIVE_CLASSIFICATION_SECONDS
      );
    }
    if (updated > 0) {
      const image = post.postMedias[0]?.semantics;
      const visual = promotionModel(
        image && typeof image === "object"
          ? Reflect.get(image, "probabilities")
          : null
      );
      const authored = promotionModel(decision?.probabilities);
      // A review or an artwork caption overrides a sales poster within it.
      const model = post.content.trim() ? authored : visual;
      const candidate = {
        id: post.id,
        userId: post.userId,
        content: post.content,
        embeds: post.embeds,
        attachments: post.postMedias,
      };
      let evidence: PromotionEvidence | undefined;
      try {
        const eligible =
          workerEnv.CLASSIFIER_URL &&
          promotionCard(candidate) &&
          (await prisma.orm.public.Posts.select("id")
            .where((item) =>
              and(
                item.id.eq(postId),
                item.content.eq(post.content),
                item.moderated.eq(false),
                communityVisibilityWhere("")(item)
              )
            )
            .first());
        const batch = eligible
          ? await classifyPromotions([candidate])
          : undefined;
        evidence = batch?.get(candidate);
        await recordPromotionObservations([
          { post: candidate, model, evidence },
        ]);
      } catch {
        // Queue only the revision and scores. Do not duplicate content or
        // charge the language/embedding providers again for a cache outage.
        try {
          const pending = JSON.stringify({
            postId,
            key: promotionDecisionKey(candidate),
            model,
            evidence,
          });
          const result = await redis
            .multi()
            .zadd(promotionRetries, "NX", Date.now(), pending)
            .zremrangebyrank(promotionRetries, 0, -1025)
            .expire(promotionRetries, 86_400)
            .exec();
          if (!result || result.some(([error]) => error)) {
            throw new Error("Could not queue promotion decision");
          }
          mediaLogger.warn({}, "Promotion write queued for retry");
        } catch {
          mediaLogger.warn({}, "Unable to queue promotion write");
        }
      }
    }
    if (
      updated > 0 &&
      !embedding.length &&
      text.trim() &&
      workerEnv.EMBEDDING_ENABLED
    ) {
      if (embeddingError) {
        throw embeddingError;
      }
      throw new EmbeddingDeferredError("unavailable", Date.now() + 15 * 60_000);
    }
    if (updated > 0 && classificationError) {
      throw classificationError;
    }
  } finally {
    await redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0",
      1,
      lockKey,
      owner
    );
  }
}

const promotionRetries = "media:promotion:retry:v1";
const retrySchema = z.strictObject({
  postId: z.uuid(),
  key: z.string().max(200),
  model: z.unknown().transform(promotionModel),
  evidence: z.enum(PROMOTION_EVIDENCE).optional(),
});

// Read without popping so a failed write or process restart keeps the work.
// Reload the exact revision, skipping deleted, edited and moderated posts.
export async function retryPromotionWrites() {
  const raw = await redis.zrange(promotionRetries, 0, 31);
  if (!raw.length) {
    return;
  }
  const jobs = raw.flatMap((item) => {
    try {
      return [retrySchema.parse(JSON.parse(item))];
    } catch {
      return [];
    }
  });
  if (jobs.length) {
    const ids = jobs.map((job) => job.postId);
    const rows = await prisma.orm.public.Posts.select(
      "id",
      "userId",
      "content",
      "embeds"
    )
      .include("postMedias", (media) => media.select("id"))
      .where((item) => and(item.id.in(ids), item.moderated.eq(false)))
      .all();
    const candidates = new Map(
      rows.map(({ postMedias, ...row }) => {
        const post = { ...row, attachments: postMedias };
        return [promotionDecisionKey(post), post];
      })
    );
    await recordPromotionObservations(
      jobs.flatMap(({ postId, key, model, evidence }) => {
        const post = candidates.get(key);
        return post?.id === postId
          ? [{ post, model, evidence, fillMissingOnly: true }]
          : [];
      })
    );
  }
  await redis.zrem(promotionRetries, ...raw);
}
