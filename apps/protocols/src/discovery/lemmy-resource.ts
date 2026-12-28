import { createHash } from "node:crypto";

import { ProtocolError } from "@asm/protocols/contracts";
import {
  BoundedReadQueue,
  SharedReadCache,
  consumeSourceBudget,
  lemmyCurated,
  lemmySeeds,
  lemmyUrl,
  parseLemmyDirectory,
  readJsonBounded,
  retryAfterMs,
} from "@asm/protocols/discovery";
import type { LemmyQuery, SharedReadStore } from "@asm/protocols/discovery";
import { z } from "zod";

const id = z.coerce.number().int().positive().max(2_147_483_647);
const operation = z.union([
  z.strictObject({ kind: z.literal("directory") }),
  z.strictObject({ kind: z.literal("curated"), name: z.enum(lemmyCurated) }),
  z.strictObject({ kind: z.enum(["community", "post", "comments"]), id }),
  z.strictObject({
    kind: z.literal("posts"),
    id,
    sort: z.enum(["active", "hot", "new", "top"]),
    cursor: z.string().min(1).max(256).optional(),
  }),
]);

type Budget = Parameters<typeof consumeSourceBudget>[0];
type Transport = (url: string, init: RequestInit) => Promise<Response>;

export function createLemmyResource(
  budget: Budget,
  store?: SharedReadStore,
  transport: Transport = fetch
) {
  const queue = new BoundedReadQueue({
    concurrency: 8,
    maxQueued: 24,
    maxWaitMs: 750,
  });
  const cache = new SharedReadCache({
    queue,
    store,
    ttlMs: 45_000,
    deadlineMs: 4500,
    maxPending: 48,
    parse: (value: unknown) => value,
  });
  const versions = new Map<string, { version: 3 | 4; expires: number }>();
  const probes = new Map<string, Promise<unknown>>();
  const cooldown = new Map<string, number>();

  async function download(
    seed: string,
    version: 3 | 4,
    query: LemmyQuery,
    signal: AbortSignal
  ) {
    if (
      (cooldown.get(seed) ?? 0) > Date.now() ||
      (await consumeSourceBudget(budget, `ratelimit:protocols:lemmy:${seed}`, {
        limit: 90,
        burst: 16,
      }))
    ) {
      throw new ProtocolError("rate_limited", "Lemmy read budget exhausted", 3);
    }
    const response = await transport(lemmyUrl(seed, version, query), {
      cache: "no-store",
      redirect: "error",
      signal,
      headers: {
        accept: "application/json",
        "user-agent": "asocialmedia/1.0 (+https://asocialmedia.cc)",
      },
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404 || response.status === 410) {
        return null;
      }
      if (response.status === 429) {
        const wait = Math.ceil(
          (retryAfterMs(response.headers.get("retry-after")) ?? 30_000) / 1000
        );
        cooldown.set(seed, Date.now() + wait * 1000);
        throw new ProtocolError("rate_limited", "Lemmy is busy", wait);
      }
      throw new ProtocolError("unavailable", "Lemmy unavailable");
    }
    return readJsonBounded(response, 2 * 1024 * 1024, signal);
  }

  async function probeVersion(seed: string, signal: AbortSignal) {
    const listing = await download(seed, 4, { kind: "directory" }, signal);
    if (listing !== null) {
      parseLemmyDirectory(listing);
    }
    return listing;
  }

  // Probe only the public list. A missing post on a v4 server is a withdrawal,
  // never a reason to retry an older API or a different instance.
  function read(
    seed: string,
    query: LemmyQuery,
    signal: AbortSignal
  ): Promise<unknown> {
    const key = createHash("sha256")
      .update(JSON.stringify(query))
      .digest("hex");
    return cache.readWithSignal(
      `asm:protocols:lemmy:v1:${seed}:${key}`,
      async (deadline) => {
        let known = versions.get(seed);
        if (!known || known.expires <= Date.now()) {
          let pending = probes.get(seed);
          if (!pending) {
            pending = probeVersion(seed, deadline);
            probes.set(seed, pending);
          }
          let probe: unknown;
          try {
            probe = await pending;
          } finally {
            probes.delete(seed);
          }
          known = {
            version: probe === null ? 3 : 4,
            expires: Date.now() + 3_600_000,
          };
          versions.set(seed, known);
          if (known.version === 4 && query.kind === "directory") {
            return probe;
          }
        }
        const result = await download(seed, known.version, query, deadline);
        if (query.kind === "directory" && result === null) {
          versions.delete(seed);
          throw new ProtocolError("unavailable", "Lemmy listing unavailable");
        }
        return result;
      },
      signal
    );
  }

  return async (request: Request) => {
    const params = new URL(request.url).searchParams;
    const seed = z.enum(lemmySeeds).safeParse(params.get("seed"));
    params.delete("seed");
    const query = operation.safeParse(Object.fromEntries(params));
    if (!seed.success || !query.success) {
      throw new ProtocolError("invalid_input", "Invalid Lemmy request");
    }
    try {
      return { result: await read(seed.data, query.data, request.signal) };
    } catch (error) {
      if (error instanceof ProtocolError) {
        throw error;
      }
      throw new ProtocolError("unavailable", "Lemmy read failed");
    }
  };
}
