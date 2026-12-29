import { setImmediate as yieldToRequests } from "node:timers/promises";

import { discoveryLinkText } from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";
import { z } from "zod";

type Vectors = ReadonlyMap<string, Float32Array>;
const term = z
  .string()
  .min(3)
  .max(48)
  .regex(/^[\p{L}\p{N} _-]+$/u);
export const captionCatalog = z.object({
  at: z.number().int(),
  edges: z.array(z.tuple([term, z.array(term).max(3)])).max(256),
  rows: z
    .array(
      z.object({
        id: z.string().startsWith("at://").max(512),
        revision: z.string().min(1).max(512),
        video: z.boolean(),
        labels: z
          .array(z.tuple([term, z.number().finite().min(0).max(1)]))
          .max(3),
      })
    )
    .max(640),
});
export type CaptionCatalog = z.infer<typeof captionCatalog>;
type Reference = CaptionCatalog["rows"][number];

export function captionText(post: ExternalPost) {
  return [post.text, discoveryLinkText(post)]
    .filter(Boolean)
    .join(" ")
    .normalize("NFKC")
    .replaceAll(/https?:\/\/\S+|@\S+|#[\p{L}\p{N}\p{M}_]+/giu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .slice(0, 512);
}

function distribution(sum: number, squares: number, n: number) {
  const mean = sum / n;
  return { mean, deviation: Math.sqrt(Math.max(0, squares / n - mean * mean)) };
}

// A caption needs to be unusual among documents for this subject and among
// subjects for this document. Flat distributions carry no positive evidence.
export async function measureCaptions(vectors: Vectors, anchors: Vectors) {
  const result = new Map<string, Reference["labels"]>();
  if (vectors.size < 32 || anchors.size < 32) {
    return result;
  }
  const terms = [...anchors];
  const sums = new Float64Array(terms.length);
  const squares = new Float64Array(terms.length);
  const rows = [];
  for (const [key, vector] of vectors) {
    const scores = new Float32Array(terms.length);
    let total = 0;
    let squared = 0;
    for (const [index, [, anchor]] of terms.entries()) {
      let value = 0;
      for (let k = 0; k < vector.length; k += 1) {
        value += vector[k] * anchor[k];
      }
      scores[index] = value;
      sums[index] += value;
      squares[index] += value * value;
      total += value;
      squared += value * value;
    }
    rows.push({
      key,
      scores,
      stats: distribution(total, squared, terms.length),
    });
    if (rows.length % 16 === 0) {
      // oxlint-disable-next-line no-await-in-loop -- yield between bounded CPU batches
      await yieldToRequests();
    }
  }
  const stats = terms.map((_, i) =>
    distribution(sums[i], squares[i], rows.length)
  );
  for (const row of rows) {
    const labels: Reference["labels"] = [];
    for (const [i, [name]] of terms.entries()) {
      const column = stats[i];
      const score = row.scores[i];
      if (
        !column ||
        !(score >= 0.24 && column.deviation > 0 && row.stats.deviation > 0)
      ) {
        continue;
      }
      const evidence = Math.min(
        (score - column.mean) / column.deviation,
        (score - row.stats.mean) / row.stats.deviation
      );
      if (evidence >= 2.4) {
        labels.push([name, Math.min(1, Math.round(evidence * 20) / 100)]);
      }
    }
    if (labels.length) {
      result.set(row.key, labels.toSorted((a, b) => b[1] - a[1]).slice(0, 3));
    }
  }
  return result;
}

export function selectCaptionEvidence(
  catalog: CaptionCatalog | null,
  interests: readonly string[],
  clips: boolean
) {
  const terms = new Set(
    interests.map((s) => s.normalize("NFKC").trim().toLowerCase())
  );
  const related = new Set<string>();
  const scores = new Map<string, number>();
  const candidates: Reference[] = [];
  for (const [root, neighbors] of catalog?.edges ?? []) {
    if (terms.has(root)) {
      for (const neighbor of neighbors) {
        related.add(neighbor);
      }
    }
  }
  for (const row of catalog?.rows ?? []) {
    if (clips && !row.video) {
      continue;
    }
    let strength = 0;
    for (const [name, score] of row.labels) {
      if (terms.has(name)) {
        strength = Math.max(strength, score);
      }
    }
    if (strength > 0) {
      scores.set(JSON.stringify([row.id, row.revision]), strength);
      candidates.push(row);
    }
  }
  const confidence = (post: Pick<ExternalPost, "id" | "revision">) =>
    scores.get(JSON.stringify([post.id, post.revision])) ?? 0;
  return {
    related: [...related],
    confidence,
    candidates: candidates
      .toSorted((a, b) => confidence(b) - confidence(a))
      .slice(0, 24),
  };
}
