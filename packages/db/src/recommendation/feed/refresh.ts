import { createHash } from "node:crypto";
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
const parallelism = availableParallelism() >= 4 ? 2 : 1;
export function refreshBudget(raw: string | undefined, slots: number) {
  const configured = Number(raw);
  const rate =
    Number.isInteger(configured) && configured >= 1 && configured <= 32
      ? configured
      : slots * 2;
  // Reserve four seconds of each cycle for new readers and event wakeups.
  return { rate, scopes: Math.min(512, rate * 20) };
}
const budget = refreshBudget(process.env.ASM_REFRESH_PER_SECOND, parallelism);
const costKey = "rec:refresh:slot-ms:v1";
const observeCost = `
local elapsed=math.min(20000,math.max(1,tonumber(ARGV[1])))
local previous=tonumber(redis.call('GET',KEYS[1])) or elapsed
local smoothed=math.ceil((previous*7+elapsed)/8)
redis.call('SET',KEYS[1],smoothed,'EX',60)
return smoothed`;
const admission = `
local t=redis.call('TIME')
local now=t[1]*1000+math.floor(t[2]/1000)
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now)
local cap=tonumber(ARGV[4])
local cost=tonumber(redis.call('GET',KEYS[3]))
if cost and cost>0 then cap=math.min(cap,math.max(1,math.floor(20000/cost))) end
if not redis.call('ZSCORE',KEYS[1],ARGV[1]) and redis.call('ZCARD',KEYS[1])>=cap then return 0 end
redis.call('ZADD',KEYS[1],now+ARGV[3],ARGV[1])
redis.call('PEXPIRE',KEYS[1],ARGV[3])
redis.call('SET',KEYS[2],ARGV[2],'PX',ARGV[3])
for i=4,#KEYS do
 redis.call('ZREMRANGEBYSCORE',KEYS[i],'-inf',now)
 redis.call('ZADD',KEYS[i],now+ARGV[3],ARGV[1])
 redis.call('PEXPIRE',KEYS[i],ARGV[3])
end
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
  bluesky?: {
    federated?: true;
    profile: string;
    locale: string;
    content: "all" | "video";
    mode?: "trending";
  };
}
const generalKey = "rec:refresh:general";
function interestKeys(topics: readonly string[]) {
  const normalized = topics
    .slice(0, 12)
    .map((tag) => tag.trim().toLowerCase().replace(/^#+/u, ""))
    .filter(Boolean);
  return [...new Set(normalized)].map(
    (tag) =>
      `rec:refresh:topic:${createHash("sha256").update(tag).digest("hex")}`
  );
}

export async function registerFeedActivity(
  options: RefreshOptions,
  interests: readonly string[] = []
) {
  if (options.networkProfile && !options.networkScope) {
    return false;
  }
  const scope = preparationKey(options).slice(-64);
  const payload = JSON.stringify({ ...options, cursor: undefined });
  if (Buffer.byteLength(payload) > 65_536) {
    return false;
  }
  const routes = options.contentKind === "gust" ? [] : interestKeys(interests);
  if (!routes.length && options.contentKind !== "gust") {
    routes.push(generalKey);
  }
  const accepted = await stateRedis.eval(
    admission,
    3 + routes.length,
    activeKey,
    `rec:refresh:${scope}`,
    costKey,
    ...routes,
    scope,
    payload,
    activeMs,
    budget.scopes
  );
  if (accepted !== 1) {
    return false;
  }
  await refreshQueue().add(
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
function refreshQueue() {
  if (!producer) {
    producer = new Queue<Refresh>(name, {
      connection: { ...connection(), maxRetriesPerRequest: 1 },
    });
    producer.on("error", report);
  }
  return producer;
}

// A publication advances only recent readers. BullMQ owns the delayed-to-ready transition.
export async function wakeActiveFeeds(topics: readonly string[] = []) {
  if (
    process.env.ASM_FEED_REFRESH !== "1" ||
    !process.env.ASM_SCHEDULER_URL ||
    !process.env.ASM_SCHEDULER_TOKEN
  ) {
    return;
  }
  const now = Date.now();
  const routes = [...interestKeys(topics), generalKey];
  const readers = await Promise.all(
    routes.map((route) =>
      stateRedis.zrevrangebyscore(
        route,
        "+inf",
        now + activeMs - 45_000,
        "LIMIT",
        0,
        budget.rate
      )
    )
  );
  const scopes = [...new Set(readers.flat())].slice(0, budget.rate);
  if (
    !scopes.length ||
    !(await stateRedis.set("rec:refresh:wake", "1", "PX", 6000, "NX"))
  ) {
    return;
  }
  await Promise.all(
    scopes.map(async (scope) => {
      const job = await refreshQueue().getJob(scope);
      const due = job?.data.dueAt;
      if (
        !job ||
        !due ||
        due < now + 1500 ||
        due > now + refreshMs - 6000 ||
        job.attemptsMade
      ) {
        return;
      }
      try {
        await job.promote();
      } catch (error) {
        if (await job.isDelayed()) {
          throw error;
        }
      }
    })
  );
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
      const durationMs = Date.now() - started;
      const lagMs = Math.max(0, started - (job.data.dueAt ?? job.timestamp));
      // Count bounded queue delay as pressure. A lease miss did not measure preparation.
      if (published) {
        await stateRedis
          .eval(
            observeCost,
            1,
            costKey,
            Math.ceil((durationMs + Math.min(1000, lagMs)) / parallelism)
          )
          .catch(report);
      }
      const surface =
        options.nativeQuery === undefined ? "personalized" : "native";
      logger.info(
        {
          event: "feed.refresh.completed",
          queue_lag_ms: lagMs,
          duration_ms: durationMs,
          surface: options.bluesky ? "bluesky" : surface,
          mode:
            options.bluesky?.mode ??
            (options.nativeQuery &&
            new URLSearchParams(options.nativeQuery).get("mode") === "trending"
              ? "trending"
              : "personalized"),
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
      concurrency: parallelism,
      limiter: { max: budget.rate, duration: 1000 },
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
