import { expect, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

import { inventoryPost } from "./discovery-fixtures";
import { matchesInventoryWatch } from "./discovery-inventory";
import {
  recentSupplyPlan,
  refreshRecentSupply,
  tryRecentSupply,
} from "./recent-supply";

const now = Date.now();
const hour = 3_600_000;
const topic = crypto.randomUUID().replaceAll("-", "");
const watch = {
  content: "all" as const,
  mode: "trending" as const,
  explicit: false,
  locale: "en",
  topics: [topic],
};
const video = {
  ...watch,
  content: "video" as const,
  mode: "personalized" as const,
};

test("only focused public shortfalls borrow a scheduled refresh", () => {
  expect(
    recentSupplyPlan({ ...watch, explicit: true, topics: ["nsfw"] }, [], now)
  ).toBeUndefined();
  expect(recentSupplyPlan({ ...watch, topics: [] }, [], now)).toBeUndefined();
  expect(
    recentSupplyPlan({ ...watch, mode: "latest" }, [], now)
  ).toBeUndefined();
  const fresh = Array.from({ length: 20 }, (_, i) => inventoryPost(i, topic));
  expect(recentSupplyPlan(watch, fresh, now)).toBeUndefined();
  const older = fresh.map((post) => ({
    ...post,
    createdAt: new Date(now - 4 * hour).toISOString(),
  }));
  expect(recentSupplyPlan(watch, older, now)?.hours).toBe(1);
  expect(recentSupplyPlan(video, older, now)?.hours).toBe(6);
  expect(
    recentSupplyPlan(
      watch,
      Array.from({ length: 20 }, () => older[0] ?? inventoryPost(0)),
      now
    )?.hours
  ).toBe(6);
  const plan = recentSupplyPlan(watch, [], now);
  expect(plan?.lease).not.toContain(topic);
  expect(plan?.lease).toBe(
    recentSupplyPlan({ ...watch, mode: "personalized" }, [], now)?.lease
  );
  expect(plan?.lease).not.toBe(recentSupplyPlan(video, [], now)?.lease);
  expect(
    recentSupplyPlan({ ...watch, locale: "all" }, [], now)?.language
  ).toBeUndefined();
  const multi = { ...watch, topics: [topic, "another"] };
  expect(recentSupplyPlan(multi, [], now)?.topic).not.toBe(
    recentSupplyPlan(multi, [], now + 60_000)?.topic
  );
});

function scenario(items: ExternalPost[]) {
  const plans = new Set<string>();
  const retained: ExternalPost[] = [];
  const calls: unknown[][] = [];
  const options: Parameters<typeof refreshRecentSupply>[0] = {
    acquire: (lease) => {
      if (plans.has(lease)) {
        return Promise.resolve(false);
      }
      plans.add(lease);
      return Promise.resolve(true);
    },
    watch,
    head: [],
    now,
    client: {
      allowsRecommendations: () => Promise.resolve(true),
      searchPosts: (...params) => {
        calls.push(params);
        return Promise.resolve({ items, cursor: null });
      },
    },
    inventory: {
      put: (posts, started) => {
        expect(started).toBe(now);
        retained.push(...posts);
        return Promise.resolve();
      },
    },
  };
  return { options, retained, calls };
}

test("a video refresh requests recent clips, discards wrong-language pages, deduplicates and keeps a bounded author share", async () => {
  const eligible = inventoryPost(2, topic);
  const sample = scenario([
    eligible,
    eligible,
    inventoryPost(3, topic),
    inventoryPost(4, "foreign"),
    { ...inventoryPost(6, topic), languages: ["fr"] },
    {
      ...inventoryPost(8, topic),
      createdAt: new Date(now - 73 * hour).toISOString(),
    },
    { ...inventoryPost(10, topic), author: eligible.author },
    { ...inventoryPost(12, topic), author: eligible.author },
    {
      ...inventoryPost(14, topic),
      createdAt: new Date(now + hour).toISOString(),
    },
  ]);
  const [first, second] = await Promise.all([
    refreshRecentSupply({ ...sample.options, watch: video }),
    refreshRecentSupply({ ...sample.options, watch: video }),
  ]);
  expect(first).toMatchObject({
    authors: 1,
    eligible: 2,
    kind: "clips",
    hours: 72,
  });
  expect(second).toBeUndefined();
  expect(sample.retained.map((p) => p.id)).toEqual([
    eligible.id,
    inventoryPost(10, topic).id,
  ]);
  expect(sample.calls).toHaveLength(1);
  expect(sample.calls[0]).toEqual([
    topic,
    "latest",
    expect.objectContaining({ hasVideo: true, limit: 50, language: "en" }),
  ]);
});

test("rising searches bound the date and leave new originals eligible for rechecks without faking trend evidence", async () => {
  const first = inventoryPost(3, topic, 0);
  const rising = inventoryPost(4, topic, 40);
  const sample = scenario([
    first,
    rising,
    {
      ...inventoryPost(5, topic),
      createdAt: new Date(now - 12 * hour).toISOString(),
    },
  ]);
  const report = await refreshRecentSupply(sample.options);
  expect(report).toMatchObject({
    authors: 2,
    eligible: 2,
    kind: "rising",
    hours: 6,
    trending: 1,
  });
  expect(sample.calls[0]).toEqual([
    topic,
    "top",
    expect.objectContaining({
      hasVideo: false,
      limit: 50,
      since: new Date(
        Math.floor(now / 60_000) * 60_000 - 6 * hour
      ).toISOString(),
    }),
  ]);
  expect(
    sample.retained.filter((row) => matchesInventoryWatch(row, watch, now))
  ).toEqual([rising]);
});

test("when the source fails no historical page or watch is rewritten", async () => {
  const sample = scenario([]);
  sample.options.client.searchPosts = () =>
    Promise.reject(new Error("cooldown"));
  const failures: unknown[] = [];
  expect(
    await tryRecentSupply(sample.options, (error) => failures.push(error))
  ).toBeNull();
  expect(failures).toEqual([new Error("cooldown")]);
  expect(sample.retained).toEqual([]);
  expect(await refreshRecentSupply(sample.options)).toBeUndefined();
});

test("permissive watches share the strict supply lease without republishing restricted media", async () => {
  const permissive = { ...video, explicit: true, topics: ["nsfw", topic] };
  expect(recentSupplyPlan(permissive, [], now)).toEqual(
    recentSupplyPlan(video, [], now)
  );
  const safe = inventoryPost(2, topic);
  const flagged = { ...inventoryPost(4, topic), labels: ["porn"] };
  const sample = scenario([safe, flagged]);
  const result = await refreshRecentSupply({
    ...sample.options,
    watch: permissive,
  });
  expect(result?.eligible).toBe(1);
  expect(sample.retained).toEqual([safe]);
});

test("refill withholds opt-outs and unresolved authors, preserves allowed items and probes an author only once", async () => {
  const entries = Array.from({ length: 9 }, (_, i) =>
    inventoryPost(i + 1, topic)
  );
  const sample = scenario([
    ...entries,
    { ...inventoryPost(30, topic), author: inventoryPost(1, topic).author },
  ]);
  const checked: string[] = [];
  sample.options.client.allowsRecommendations = (did) => {
    checked.push(did);
    if (did === entries[2]?.author.id) {
      return Promise.reject(new Error("timeout"));
    }
    return Promise.resolve(did !== entries[1]?.author.id);
  };
  const report = await refreshRecentSupply(sample.options);
  expect(report).toMatchObject({
    authors: 4,
    eligible: 5,
    policyWithheld: 5,
    policyIncomplete: true,
  });
  expect(checked).toEqual(entries.slice(0, 6).map((entry) => entry.author.id));
  expect(sample.retained.map((post) => post.id)).toEqual(
    [1, 4, 5, 6, 30].map((index) => inventoryPost(index, topic).id)
  );
});

test("an opted out author never reaches inventory even on an otherwise successful refill", async () => {
  const sample = scenario([inventoryPost(2, topic, 100)]);
  sample.options.client.allowsRecommendations = () => Promise.resolve(false);
  expect(await refreshRecentSupply(sample.options)).toMatchObject({
    eligible: 0,
    authors: 0,
    policyWithheld: 1,
    policyIncomplete: false,
    trending: 0,
  });
  expect(sample.retained).toEqual([]);
});

test("a full search page wakes readers in bounded frames after author checks and storage", async () => {
  const sample = scenario(
    Array.from({ length: 50 }, (_, i) => inventoryPost(i + 1, topic))
  );
  const events: string[][] = [];
  sample.options.client.allowsRecommendations = (did) =>
    Promise.resolve(did !== inventoryPost(1, topic).author.id);
  sample.options.publish = (ids) => {
    expect(sample.retained.length).toBe(49);
    events.push(ids);
    return Promise.resolve();
  };
  await refreshRecentSupply(sample.options);
  expect(events.map((event) => event.length)).toEqual([25, 24]);
  expect(events.flat()).toEqual(sample.retained.map((post) => post.id));
});
