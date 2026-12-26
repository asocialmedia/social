import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import {
  encodeRankTask,
  rankingKeys,
  rankSnapshot,
} from "@asm/protocols/discovery";
import type {
  FeedDiversityConfig,
  RankablePost,
  ScoredCandidate,
} from "@asm/protocols/discovery";

import { redis } from "../../redis";

const enqueue = `
local prior = redis.call("GET", KEYS[1])
if prior then return prior end
if redis.call("EXISTS", KEYS[2]) == 0 or redis.call("LLEN", KEYS[3]) >= 32 then return false end
redis.call("SET", KEYS[1], ARGV[1], "PX", 250)
redis.call("RPUSH", KEYS[3], ARGV[2])
redis.call("PEXPIRE", KEYS[3], 500)
return ARGV[1]
`;

async function requestOrder(payload: string, signal: AbortSignal) {
  const id = createHash("sha256").update(payload).digest("hex");
  const key = rankingKeys.prefix + id;
  const token = crypto.randomUUID();
  let answer = await redis.eval(
    enqueue,
    3,
    key,
    rankingKeys.ready,
    rankingKeys.waiting,
    token,
    JSON.stringify([id, token, payload])
  );
  for (const delay of [2, 4, 8, 12]) {
    if (typeof answer !== "string") {
      return null;
    }
    if (answer.startsWith("[")) {
      break;
    }
    // Each read observes the previous attempt and stays within the caller's deadline.
    // oxlint-disable-next-line no-await-in-loop
    await sleep(delay);
    if (signal.aborted) {
      return null;
    }
    // oxlint-disable-next-line no-await-in-loop
    answer = await redis.get(key);
  }
  if (typeof answer !== "string" || !answer.startsWith("[")) {
    return null;
  }
  const result: unknown = JSON.parse(answer);
  return Array.isArray(result) ? result : null;
}

export async function scheduleRanking<T extends RankablePost>(
  candidates: ScoredCandidate<T>[],
  config: FeedDiversityConfig,
  dispatch = requestOrder
): Promise<T[]> {
  const local = () => rankSnapshot(candidates, config);
  if (candidates.length < 256 || candidates.length > 1200) {
    return local();
  }
  const { payload, sorted } = encodeRankTask(candidates, config);
  if (payload.length > 65_536) {
    return local();
  }
  const controller = new AbortController();
  try {
    const order = await Promise.race([
      dispatch(payload, controller.signal),
      sleep(35, null, { signal: controller.signal }),
    ]);
    if (
      order &&
      order.length === sorted.length &&
      new Set(order).size === sorted.length
    ) {
      const posts: T[] = [];
      for (const index of order) {
        if (typeof index !== "number" || !Number.isInteger(index)) {
          return local();
        }
        const candidate = sorted[index];
        if (!candidate) {
          return local();
        }
        posts.push(candidate.post);
      }
      return posts;
    }
  } catch {
    // Lost capacity cannot block rendering or relax the caller's candidate policy.
  } finally {
    controller.abort();
  }
  return local();
}
