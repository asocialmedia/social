import {
  getBlockingRedisClient,
  incrementLegacyPostViewCount,
  POST_VIEWS_KEY_PREFIX,
  POST_VIEWS_SET,
  prisma,
  redis,
  VIEWS_CONSUMER_PREFIX,
  VIEWS_GROUP,
  VIEWS_STREAM,
  computeViewMilestoneAura,
} from "@asm/db";

import { resolveLogger, withSpan } from "../runtime/log";
import type { WorkerLogger } from "../runtime/log";

const BATCH_SIZE = 500;
const BLOCK_MS = 2000;

// Aura is awarded per milestone tier crossed between the last awarded view
// count and the new total. The tier table lives in the aura economy config;
// this wrapper keeps the historical return shape for callers and tests.
export function computeViewAura(
  lastAwarded: number,
  newTotal: number
): { aura: number; lastAwardedViewCount: number } {
  const { aura } = computeViewMilestoneAura(lastAwarded, newTotal);
  return { aura, lastAwardedViewCount: newTotal };
}

interface ViewDelta {
  delta: number;
  postId: string;
}

interface FlushResult {
  auraAwarded: number;
  deletedKeys: number;
  flushedPosts: number;
}

async function persistViewDeltas(
  deltas: ViewDelta[],
  retries = 2
): Promise<number> {
  try {
    return await prisma.transaction(async (tx) => {
      let flushed = 0;
      for (const { delta, postId } of deltas) {
        // oxlint-disable-next-line no-await-in-loop -- retain deterministic lock order in the transaction.
        flushed += await incrementLegacyPostViewCount(tx, postId, delta);
      }
      return flushed;
    });
  } catch (error) {
    if (
      retries &&
      error instanceof Error &&
      "sqlState" in error &&
      (error.sqlState === "40001" || error.sqlState === "40P01")
    ) {
      return await persistViewDeltas(deltas, retries - 1);
    }
    throw error;
  }
}

// Drain display-only counters from older web instances during rollout.
export function flushViewDeltas(
  postIds: string[],
  logger?: WorkerLogger
): Promise<FlushResult> {
  const log = resolveLogger(logger);
  const uniqueIds = [...new Set(postIds)].toSorted();
  const result: FlushResult = {
    auraAwarded: 0,
    deletedKeys: 0,
    flushedPosts: 0,
  };
  if (uniqueIds.length === 0) {
    return Promise.resolve(result);
  }
  return withSpan(
    "view-flush",
    async () => {
      const pipeline = redis.pipeline();
      for (const postId of uniqueIds) {
        pipeline.getdel(`${POST_VIEWS_KEY_PREFIX}${postId}`);
      }
      const counters = await pipeline.exec();
      const deltas = uniqueIds.flatMap((postId, index): ViewDelta[] => {
        const delta = Math.trunc(Number(counters?.[index]?.[1] ?? 0));
        return delta > 0 ? [{ delta, postId }] : [];
      });

      result.flushedPosts = deltas.length ? await persistViewDeltas(deltas) : 0;
      result.deletedKeys = deltas.length;
      await redis.srem(POST_VIEWS_SET, ...uniqueIds);
      if (result.flushedPosts) {
        log.info(
          { flushedPosts: result.flushedPosts },
          "legacy view counts flushed"
        );
      }
      return result;
    },
    { "batch.size": uniqueIds.length }
  );
}

// Blocks on the view stream and flushes whatever arrives. Returns the number
// of entries consumed. Called in a loop by the worker.
export async function consumeViewStream(
  consumerName: string,
  logger?: WorkerLogger
): Promise<number> {
  const log = resolveLogger(logger);
  const blockingClient = getBlockingRedisClient();
  const entries = await blockingClient.xreadgroup(
    "GROUP",
    VIEWS_GROUP,
    consumerName,
    "COUNT",
    BATCH_SIZE,
    "BLOCK",
    BLOCK_MS,
    "STREAMS",
    VIEWS_STREAM,
    ">"
  );

  if (!entries || entries.length === 0) {
    return 0;
  }

  const [stream] = entries;
  const items = stream?.[1] ?? [];
  const entryIds: string[] = [];
  const postIds: string[] = [];

  for (const [entryId, fields] of items) {
    entryIds.push(entryId);
    if (!fields) {
      continue;
    }
    for (let i = 0; i < fields.length; i += 2) {
      if (fields[i] === "postId") {
        postIds.push(fields[i + 1] as string);
      }
    }
  }

  await flushViewDeltas(postIds, log);

  if (entryIds.length > 0) {
    await redis.xack(VIEWS_STREAM, VIEWS_GROUP, ...entryIds);
  }

  log.debug(
    { entries: entryIds.length, posts: postIds.length },
    "view stream batch"
  );
  return entryIds.length;
}

export function createViewConsumer() {
  return consumeViewStream.bind(
    null,
    `${VIEWS_CONSUMER_PREFIX}-${process.pid}`
  );
}
