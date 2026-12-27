import { createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import {
  encodeRankTask,
  encodeWorldMixTask,
  mixWorldSnapshot,
  readJsonBounded,
  rankSnapshot,
} from "@asm/protocols/discovery";
import type {
  FeedDiversityConfig,
  RankablePost,
  ScoredCandidate,
  WorldMixCandidate,
  WorldRotationState,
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

export async function scheduleWorldMix<T extends RankablePost>(
  candidates: WorldMixCandidate<T>[],
  config: FeedDiversityConfig,
  rotation?: WorldRotationState,
  dispatch = requestOrder
): Promise<T[]> {
  const local = () => mixWorldSnapshot(candidates, rotation);
  if (
    (dispatch === requestOrder && !process.env.ASM_SCHEDULER_URL) ||
    candidates.length < 32 ||
    candidates.length > 1200
  ) {
    return local();
  }
  const { payload, sorted } = encodeWorldMixTask(candidates, config, rotation);
  const order = await scheduledPermutation(
    payload,
    sorted.length,
    false,
    undefined,
    dispatch
  );
  return order ? order.map((index) => sorted[index].post) : local();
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
  const order = await scheduledPermutation(
    payload,
    sorted.length,
    background,
    affinity,
    dispatch
  );
  return order ? order.map((index) => sorted[index].post) : local();
}

export async function scheduledPermutation(
  payload: string,
  size: number,
  background: boolean,
  affinity?: string,
  dispatch = requestOrder,
  signal?: AbortSignal
): Promise<number[] | null> {
  if (payload.length > 524_288) {
    return null;
  }
  const controller = new AbortController();
  try {
    const order = await Promise.race([
      dispatch(
        payload,
        signal
          ? AbortSignal.any([signal, controller.signal])
          : controller.signal,
        background,
        affinity
      ),
      sleep(background ? 1200 : 35, null, { signal: controller.signal }),
    ]);
    if (order && order.length === size && new Set(order).size === size) {
      const indices: number[] = [];
      for (const index of order) {
        if (
          typeof index !== "number" ||
          !Number.isInteger(index) ||
          index < 0 ||
          index >= size
        ) {
          return null;
        }
        indices.push(index);
      }
      return indices;
    }
  } catch {
    // Transport failure cannot change eligibility or cursor ownership.
  } finally {
    controller.abort();
  }
  return null;
}
