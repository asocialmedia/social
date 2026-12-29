import { afterAll, expect, test } from "bun:test";

import { ProtocolError } from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";
import Redis from "ioredis";

import { inventoryPost } from "./discovery-fixtures";
import { RedisInventoryStore } from "./discovery-inventory";
import {
  createPublicSampler,
  publicShortfall,
  publicSubjectTurn,
} from "./public-supply";

const url = process.env.REDIS_URL;
if (process.env.ASM_TEST_CONTAINERS !== "1" || !url) {
  throw new Error("Use the isolated integration database");
}
const redis = new Redis(url, { maxRetriesPerRequest: 1 });
const prefix = `test:{public-sampling-${crypto.randomUUID()}}`;
const subject = crypto.randomUUID().replaceAll("-", "");
const now = Date.now();
afterAll(async () => {
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length) {
    await redis.del(...keys);
  }
  await redis.quit();
});

test("the slow clock visits every tail term and never searches non-public strings", () => {
  const tags = Array.from({ length: 40 }, (_, i) => `subject${i}`);
  const received = new Set<string>();
  for (let i = 0; i < 210; i += 1) {
    const choice = publicSubjectTurn(
      tags.slice(0, 17),
      tags.slice(17),
      i * 30_000
    );
    if (choice) {
      received.add(choice.topic);
    }
  }
  expect(received).toEqual(new Set(tags));
  expect(publicSubjectTurn([], [], now)).toBeUndefined();
  expect(
    publicSubjectTurn(
      ["name.example", "with spaces", "@someone"],
      ["nsfw", "invalid/tag"],
      now
    )
  ).toBeUndefined();
});

test("public coverage counts distinct verified originals and chooses clips only for an actual deficit", () => {
  const photos = Array.from({ length: 12 }, (_, i) =>
    inventoryPost(i * 2 + 1, subject)
  );
  const video = Array.from({ length: 6 }, (_, i) =>
    inventoryPost(i * 2 + 2, subject)
  );
  expect(publicShortfall(subject, photos, Date.now())?.plan.kind).toBe("clips");
  expect(
    publicShortfall(subject, [...photos, ...video], Date.now())
  ).toBeUndefined();
  expect(
    publicShortfall(
      subject,
      Array.from({ length: 40 }, () => inventoryPost(1, subject)),
      Date.now()
    )?.plan.kind
  ).toBe("rising");
  expect(publicShortfall("another", photos, Date.now())?.plan.kind).toBe(
    "rising"
  );
});

function scenario(items: ExternalPost[]) {
  const scope = `${prefix}:${crypto.randomUUID()}`;
  const inventory = new RedisInventoryStore(redis, scope);
  const events: string[][] = [];
  const queries: string[] = [];
  const options: Parameters<typeof createPublicSampler>[0] = {
    scope,
    redis,
    inventory,
    busy: () => Promise.resolve(false),
    client: {
      searchPosts: (term) => {
        queries.push(term);
        return Promise.resolve({ items, cursor: null });
      },
      allowsRecommendations: (did) =>
        Promise.resolve(did !== inventoryPost(5, subject).author.id),
    },
    publish: (ids) => {
      events.push(ids);
      return Promise.resolve();
    },
  };
  return { options, events, queries, inventory };
}

test("two replicas share a public slot, cap new authors, skip known IDs and withhold rejected authors", async () => {
  const rows = Array.from({ length: 30 }, (_, i) =>
    inventoryPost(i + 1, subject)
  );
  const { options, events, queries, inventory } = scenario(rows);
  const started = Date.now();
  await inventory.put(rows.slice(0, 1), started);
  const run = () => createPublicSampler(options)([subject], () => [], started);
  const result = await Promise.all([run(), run()]);
  expect(queries).toEqual([subject]);
  expect(result.filter(Boolean)).toHaveLength(1);
  expect(result.find(Boolean)).toMatchObject({
    eligible: 11,
    authors: 11,
    policyWithheld: 1,
  });
  expect(events.flat()).not.toContain(inventoryPost(1, subject).id);
  expect(events.flat()).not.toContain(inventoryPost(5, subject).id);
  expect(events.flat()).toHaveLength(11);
  expect(await inventory.read()).toHaveLength(12);
  expect(JSON.stringify(result)).not.toContain(subject);
});

test("backpressure suppresses remote work and a Retry-After cooldown follows the next coordinator", async () => {
  const { options, queries, events } = scenario([]);
  const busy = createPublicSampler({
    ...options,
    busy: () => Promise.resolve(true),
  });
  expect(await busy([subject], () => [], now)).toBeUndefined();
  const failing = createPublicSampler({
    ...options,
    client: {
      ...options.client,
      searchPosts: () =>
        Promise.reject(new ProtocolError("rate_limited", "retry", 190)),
    },
  });
  await expect(failing([subject], () => [], now)).rejects.toThrow("retry");
  expect(
    await createPublicSampler(options)([subject], () => [], now + 30_000)
  ).toBeUndefined();
  expect(await redis.ttl(`${options.scope}:cooldown`)).toBeGreaterThan(185);
  expect(queries).toHaveLength(0);
  expect(events).toHaveLength(0);
});
