import { createHash } from "node:crypto";

import { networkSql, rawQuery, cacheRedis } from "@asm/db";
import {
  abortable,
  BoundedReadQueue,
  SharedReadCache,
  createRedisReadStore,
} from "@asm/protocols/discovery";
import { z } from "zod";

const baseWindow = z.object({
  anchor: z
    .string()
    .max(40)
    .refine((value) => Number.isFinite(Date.parse(value))),
  ids: z.array(z.string().min(1).max(128)).max(180),
});
function parseWindow(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const candidates = new SharedReadCache({
  deadlineMs: 5000,
  parse: (value) =>
    z
      .array(z.object({ id: z.string() }))
      .max(180)
      .parse(value),
  queue: new BoundedReadQueue({
    concurrency: 4,
    maxQueued: 128,
    maxWaitMs: 3000,
  }),
  store: createRedisReadStore(cacheRedis),
  ttlMs: 5000,
});

// Only candidate IDs are shared. Hydration must still apply current per-viewer visibility and feedback.
export async function nativeCandidateIds(
  options: {
    seeds: string[];
    explicit: boolean;
    mode: "personalized" | "trending" | "latest";
    gust: boolean;
    offset: number;
    anchor: string;
    notBefore: string | null;
    continuation: boolean;
    preparationScope?: string;
    // Recently served ids for this viewer. When present the read is per-viewer, so
    // it must not reuse the shared cache: the cached window is viewer-independent.
    served?: string[];
    signal: AbortSignal;
  },
  query = rawQuery
) {
  options.signal.throwIfAborted();
  const served = options.served ?? [];
  const read = async (since = options.notBefore) => {
    const result = await query<{ id: string }>(
      networkSql.pagedCandidates,
      [
        options.seeds,
        options.explicit,
        options.mode,
        options.gust,
        options.offset,
        options.anchor,
        served,
        since,
      ],
      { id: "pg/text@1" }
    );
    return result.rows;
  };
  // A background head may reuse one base window for at most 30s. Never extend
  // its TTL with deltas. Hydration rechecks age, safety, feedback and visibility.
  if (
    options.preparationScope &&
    options.mode === "personalized" &&
    !options.continuation &&
    options.offset === 0
  ) {
    const key = `rec:base:v1:${createHash("sha256")
      .update(
        JSON.stringify([
          options.preparationScope,
          options.explicit,
          options.gust,
          options.seeds,
          served,
          options.notBefore === null,
        ])
      )
      .digest("hex")}`;
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(5000)]);
    const raw = await abortable(
      cacheRedis.get(key),
      AbortSignal.any([signal, AbortSignal.timeout(15)])
    ).catch(() => null);
    signal.throwIfAborted();
    const base =
      raw && raw.length <= 65_536
        ? baseWindow.safeParse(parseWindow(raw))
        : null;
    if (
      base?.success &&
      base.data.anchor < options.anchor &&
      (!options.notBefore || base.data.anchor > options.notBefore)
    ) {
      const fresh = await abortable(read(base.data.anchor), signal);
      const ids = [
        ...new Set([...fresh.map((row) => row.id), ...base.data.ids]),
      ];
      const visited = new Set(served);
      ids.sort(
        (left, right) => Number(visited.has(left)) - Number(visited.has(right))
      );
      return { rows: ids.slice(0, 180).map((id) => ({ id })) };
    }
    const rows = await abortable(read(), signal);
    if (rows.length) {
      void cacheRedis
        .set(
          key,
          JSON.stringify({
            anchor: options.anchor,
            ids: rows.map((row) => row.id),
          }),
          "EX",
          30,
          "NX"
        )
        .catch(() => null);
    }
    return { rows };
  }
  if (options.continuation || served.length > 0) {
    return { rows: await read() };
  }
  const key = `rec:native-candidates:v2:{${createHash("sha256")
    .update(
      JSON.stringify([
        [...options.seeds].toSorted(),
        options.explicit,
        options.mode,
        options.gust,
        options.notBefore ? options.notBefore.slice(0, 16) : null,
      ])
    )
    .digest("hex")}}`;
  return { rows: await candidates.read(key, read, options.signal) };
}
