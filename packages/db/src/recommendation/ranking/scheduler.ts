import { createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import {
  encodeRankTask,
  readJsonBounded,
  rankSnapshot,
} from "@asm/protocols/discovery";
import type {
  FeedDiversityConfig,
  RankablePost,
  ScoredCandidate,
} from "@asm/protocols/discovery";

export function isPrivateScheduler(url: URL) {
  return (
    ["localhost", "127.0.0.1", "scheduler-dev"].includes(url.hostname) ||
    (url.port === "3016" &&
      /^asm-scheduler-(?:router-)?beta-[a-z0-9]{6}$/.test(url.hostname))
  );
}

export async function requestOrder(
  payload: string,
  signal: AbortSignal,
  background = false,
  affinity?: string
): Promise<unknown[] | null> {
  const base = process.env.ASM_SCHEDULER_URL;
  const token = process.env.ASM_SCHEDULER_TOKEN;
  if (!base || !token || token.length < 32) {
    return null;
  }
  const url = new URL(base);
  const local = isPrivateScheduler(url);
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:"))
  ) {
    return null;
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/v1/${background ? "prepare" : "rank"}`;
  const response = await fetch(url, {
    method: "POST",
    body: payload,
    redirect: "error",
    signal,
    headers: {
      ...(affinity
        ? {
            "x-asm-affinity": createHmac("sha256", token)
              .update(affinity)
              .digest("hex"),
          }
        : {}),
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
  });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const order = await readJsonBounded(response, 8192, signal);
  return Array.isArray(order) ? order : null;
}

export async function scheduleRanking<T extends RankablePost>(
  candidates: ScoredCandidate<T>[],
  config: FeedDiversityConfig,
  dispatch = requestOrder,
  background = false,
  affinity?: string
): Promise<T[]> {
  const local = () => rankSnapshot(candidates, config);
  if (
    (dispatch === requestOrder && !process.env.ASM_SCHEDULER_URL) ||
    candidates.length < (background ? 32 : 256) ||
    candidates.length > 1200
  ) {
    return local();
  }
  const { payload, sorted } = encodeRankTask(candidates, config);
  if (payload.length > 524_288) {
    return local();
  }
  const controller = new AbortController();
  try {
    const order = await Promise.race([
      dispatch(payload, controller.signal, background, affinity),
      sleep(background ? 1200 : 35, null, { signal: controller.signal }),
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
