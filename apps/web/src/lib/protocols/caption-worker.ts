import { setImmediate as yieldToRequests } from "node:timers/promises";

import {
  filterExternalMediaSafety,
  hiddenExternalTargets,
  redis,
} from "@asm/db";
import {
  externalPostTopics,
  publicEvidence,
  editionSignalsKey,
} from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  isFeedPromotion,
  blueskyMediaIsExplicit,
  hasRestrictedDiscoveryLabels,
  discoveryContextGap,
  isExplicitTagOrTopic,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getWebLogger } from "@/lib/otel";

import { captionKey } from "./caption-catalog";
import {
  captionText,
  measureCaptions,
  captionCatalog,
} from "./caption-evidence";
import type { CaptionCatalog } from "./caption-evidence";
import { currentPosts } from "./current-inventory";
import { publicAnchors } from "./recommendations";
import { semanticNeighbors } from "./semantic-retrieval";
import { updateSemanticIndex } from "./semantic-worker";

const labels = z.array(z.string().regex(/^[\p{L}\p{N}_]{3,48}$/u)).max(128);

export function captionDocuments(posts: ExternalPost[]) {
  const authors = new Map<string, number>();
  return posts.flatMap((post) => {
    const count = authors.get(post.author.id) ?? 0;
    if (
      count >= 2 ||
      post.source !== "bluesky" ||
      post.replyTo ||
      !post.revision ||
      post.revision.length > 512 ||
      post.id.length > 512 ||
      blueskyMediaIsExplicit(post) ||
      hasRestrictedDiscoveryLabels(post) ||
      discoveryContextGap(post) ||
      isFeedPromotion(post)
    ) {
      return [];
    }
    const text = captionText(post);
    if (text.replaceAll(/[^\p{L}\p{N}]/gu, "").length < 8) {
      return [];
    }
    authors.set(post.author.id, count + 1);
    return [
      {
        key: JSON.stringify([post.id, post.revision]),
        author: post.author.id,
        text,
        tags: publicEvidence(externalPostTopics(post), post.text),
        id: post.id,
        revision: post.revision,
        video: post.media.some((item) => item.type === "video"),
      },
    ];
  });
}

async function refresh() {
  const started = Date.now();
  if ((await redis.set(`${captionKey}:lease`, "1", "EX", 28, "NX")) !== "OK") {
    return;
  }
  const [ids, raw] = await Promise.all([
    redis.zrevrangebyscore(
      "asm:protocols:{inventory:v2}:time",
      started,
      started - 600_000,
      "LIMIT",
      0,
      640
    ),
    redis.get(editionSignalsKey),
  ]);
  if (!ids.length) {
    return;
  }
  const subjects =
    raw && raw.length < 32_768
      ? (labels.safeParse(JSON.parse(raw)).data ?? [])
      : [];
  const posts: ExternalPost[] = [];
  for (let start = 0; start < ids.length; start += 64) {
    // oxlint-disable-next-line no-await-in-loop -- keep the Redis response and script time bounded
    posts.push(...(await currentPosts(ids.slice(start, start + 64), false)));
  }
  const hidden = await hiddenExternalTargets(
    posts.flatMap((post) => [post.id, post.author.id])
  );
  const approved = await filterExternalMediaSafety(
    posts.filter((post) => !hidden.has(post.id) && !hidden.has(post.author.id)),
    { feed: true, enqueue: false }
  );
  const documents = captionDocuments(approved);
  const terms = [...new Set([...subjects, ...publicAnchors()])]
    .filter((term) => !isExplicitTagOrTopic(term))
    .slice(0, 256);
  const segment = await updateSemanticIndex("bluesky", documents, terms);
  if (!segment) {
    return;
  }
  const evidence = await measureCaptions(segment.vectors, segment.labels);
  const rows: CaptionCatalog["rows"] = [];
  for (const { key, id, revision, video } of documents) {
    const selected = evidence.get(key);
    if (selected?.length) {
      rows.push({ id, revision, video, labels: selected });
    }
  }
  const edges: CaptionCatalog["edges"] = [];
  const publicTerms = new Set(terms);
  for (const [index, term] of terms.entries()) {
    const related = semanticNeighbors([term])
      .filter((other) => publicTerms.has(other))
      .slice(0, 3);
    if (related.length) {
      edges.push([term, related]);
    }
    if (index % 12 === 11) {
      // oxlint-disable-next-line no-await-in-loop -- yield during public label comparisons
      await yieldToRequests();
    }
  }
  const snapshot = captionCatalog.parse({ at: started, rows, edges });
  if (Date.now() - started >= 28_000) {
    return;
  }
  await redis.set(captionKey, JSON.stringify(snapshot), "EX", 105);
  getWebLogger()?.info(
    {
      event: "discovery.captions",
      examined: posts.length,
      approved: approved.length,
      indexed: documents.length,
      terms: terms.length,
      edges: edges.length,
      qualified: rows.length,
      clips: rows.filter((row) => row.video).length,
      durationMs: Date.now() - started,
    },
    "Caption index refreshed"
  );
}

let timer: ReturnType<typeof setInterval> | undefined;
export function startCaptionRefresh() {
  if (timer || process.env.ASM_SEMANTIC_READS === "0") {
    return;
  }
  timer = setInterval(run, 30_000);
  timer.unref();
  void run();
}

async function run() {
  try {
    await refresh();
  } catch (error) {
    getWebLogger()?.warn(
      {
        event: "discovery.captions.failed",
        reason: error instanceof Error ? error.name : "unavailable",
      },
      "Caption index refresh deferred"
    );
  }
}
