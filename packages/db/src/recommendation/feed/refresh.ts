import { availableParallelism } from "node:os";

import { createLogger } from "@asm/logger";
import { DelayedError, Queue, Worker } from "bullmq";

import { stateRedis } from "../../redis";
import { preparationKey, preparePersonalizedFeed } from "./feed-service";
import type { GetPersonalizedFeedOptions } from "./feed-service";

const logger = createLogger({ serviceName: "feed-refresh" });
const name = "asm-feed-refresh-v1";
const activeKey = "rec:refresh:active";
const activeMs = 120_000;
const refreshMs = 24_000;
const admission = `
local t=redis.call('TIME')
local now=t[1]*1000+math.floor(t[2]/1000)
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now)
if not redis.call('ZSCORE',KEYS[1],ARGV[1]) and redis.call('ZCARD',KEYS[1])>=tonumber(ARGV[4]) then return 0 end
redis.call('ZADD',KEYS[1],now+ARGV[3],ARGV[1])
redis.call('PEXPIRE',KEYS[1],ARGV[3])
redis.call('SET',KEYS[2],ARGV[2],'PX',ARGV[3])
return 1`;
function connection() {
  const url = process.env.REDIS_URL;
  if (!url) {
    throw new Error("Feed refresh requires queue Redis");
  }
  return { url, maxRetriesPerRequest: null };
}
interface Refresh {
  dueAt?: number;
  scope: string;
}
let producer: Queue<Refresh> | undefined;
let consumer: Worker<Refresh> | undefined;
function report() {
  logger.warn(
    { event: "feed.refresh.error" },
    "Background feed refresh unavailable"
  );
}
export interface RefreshOptions extends GetPersonalizedFeedOptions {
  nativeQuery?: string;
}
export async function registerFeedActivity(options: RefreshOptions) {
  if (options.networkProfile && !options.networkScope) {
    return false;
  }
  const scope = preparationKey(options).slice(-64);
  const payload = JSON.stringify({ ...options, cursor: undefined });
  if (Buffer.byteLength(payload) > 65_536) {
    return false;
  }
  const accepted = await stateRedis.eval(
    admission,
    2,
    activeKey,
    `rec:refresh:${scope}`,
    scope,
    payload,
    activeMs,
    512
  );
  if (accepted !== 1) {
    return false;
  }
  if (!producer) {
    producer = new Queue<Refresh>(name, {
      connection: { ...connection(), maxRetriesPerRequest: 1 },
    });
    producer.on("error", report);
  }
  await producer.add(
    "refresh",
    { scope },
    {
      jobId: scope,
      priority: 1,
      attempts: 4,
      backoff: { type: "exponential", delay: 1500 },
      removeOnComplete: true,
      removeOnFail: true,
    }
  );
  return true;
}
export function startFeedRefreshWorker(
  prepare: (
    options: RefreshOptions
  ) => Promise<boolean> = preparePersonalizedFeed
) {
  if (consumer) {
    return consumer;
  }
  consumer = new Worker<Refresh>(
    name,
    async (job) => {
      const { scope } = job.data;
      if (!/^[a-f0-9]{64}$/u.test(scope) || job.id !== scope) {
        return;
      }
      const data = await stateRedis.get(`rec:refresh:${scope}`);
      if (!data) {
        return;
      }
      const options: RefreshOptions = JSON.parse(data);
      if (preparationKey(options).slice(-64) !== scope) {
        return;
      }
      const started = Date.now();
      const published = await prepare(options);
      logger.info(
        {
          event: "feed.refresh.completed",
          queue_lag_ms: Math.max(
            0,
            started - (job.data.dueAt ?? job.timestamp)
          ),
          duration_ms: Date.now() - started,
          surface:
            options.nativeQuery === undefined ? "personalized" : "native",
          published,
        },
        "Feed preparation completed"
      );
      const dueAt = Date.now() + refreshMs;
      await job.updateData({ scope, dueAt });
      await job.moveToDelayed(dueAt, job.token);
      throw new DelayedError();
    },
    {
      connection: connection(),
      concurrency: availableParallelism() >= 4 ? 2 : 1,
      limiter: { max: availableParallelism() >= 4 ? 4 : 2, duration: 1000 },
      lockDuration: 30_000,
      maxStalledCount: 2,
    }
  );
  consumer.on("error", report);
  consumer.on("failed", report);
  return consumer;
}
export async function closeFeedRefresh() {
  await Promise.all([producer?.close(), consumer?.close()]);
  producer = undefined;
  consumer = undefined;
}
