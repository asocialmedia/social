import { redis } from "@asm/db";
import {
  BoundedReadQueue,
  createRedisReadStore,
  SharedReadCache,
} from "@asm/protocols/discovery";
import { z } from "zod";

import type { HNStory } from "./types";

const positiveId = z.int().positive();
export const storyIds = z.array(positiveId).min(1).max(1000);
const story = z.object({
  by: z.string().min(1),
  descendants: z.int().nonnegative().default(0),
  id: positiveId,
  score: z.int(),
  time: positiveId,
  title: z.string().min(1),
  type: z.string().min(1),
  url: z.string().optional(),
});

// The worker refreshes these keys in place. Keep the last good copy available
// for an hour during outages. A short local cache follows cross-replica updates.
const shared = {
  maxLocalTtlMs: 5000,
  store: createRedisReadStore(redis),
  ttlMs: 3_600_000,
};

export const hackerNewsCache = {
  index: new SharedReadCache({
    ...shared,
    deadlineMs: 120_000,
    parse: (value) => storyIds.parse(value),
    queue: new BoundedReadQueue({
      concurrency: 1,
      maxQueued: 4,
      maxWaitMs: 5000,
    }),
  }),
  stories: new SharedReadCache<HNStory>({
    ...shared,
    deadlineMs: 15_000,
    parse: (value) => story.parse(value),
    queue: new BoundedReadQueue({
      concurrency: 12,
      maxQueued: 256,
      maxWaitMs: 5000,
    }),
  }),
};
