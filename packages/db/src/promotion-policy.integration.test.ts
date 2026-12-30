import { afterAll, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  recordPromotionObservations,
  promotionPolicy,
  campaignFeedback,
  promotionDecisionKey,
} from "./promotion-policy";
import { cacheRedis, getCacheRedisClient } from "./redis";
import {
  claimWorldPromotions,
  enqueueWorldPromotions,
} from "./world-promotions";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Requires disposable Redis");
}
afterAll(() => cacheRedis.disconnect());
const sales = {
  commercial: 0.99,
  solicitation: 0.98,
  creative: 0.99,
  editorial: 0.01,
};
const post = (userId: string, n: number) => ({
  id: crypto.randomUUID(),
  userId,
  content: `Shop our new designs today ${n} https://${userId}.test/shop`,
});
test("mixed batches align cached decisions by revision and ignore edits and editorial overrides", async () => {
  const user = crypto.randomUUID();
  const offer = post(user, 1);
  const review = post(user, 2);
  const ordinary = {
    id: crypto.randomUUID(),
    content: "a day in the park",
    userId: user,
  };
  await recordPromotionObservations([
    { post: offer, model: sales },
    { post: review, model: { ...sales, editorial: 0.96 } },
    { post: ordinary, model: null },
  ]);
  const policy = await promotionPolicy([review, ordinary, offer], user);
  expect([...policy.suppressed]).toEqual([offer.id]);
  const edited = await promotionPolicy([{ ...offer, content: "New artwork" }]);
  expect(edited.suppressed.size).toBe(0);
});
test("retries do not create campaigns, feedback is viewer-local and undoable", async () => {
  const author = crypto.randomUUID();
  const viewer = crypto.randomUUID();
  const posts = [1, 2, 3].map((n) => post(author, n));
  await recordPromotionObservations(
    posts.map(() => ({ post: posts[0], model: null }))
  );
  await campaignFeedback(viewer, posts[0].id, false);
  await campaignFeedback(viewer, posts[0].id, false);
  const first = await promotionPolicy(posts, viewer);
  expect(first.demoted.size).toBe(0);
  await recordPromotionObservations(
    posts.slice(1).map((item) => ({ post: item, model: null }))
  );
  await campaignFeedback(viewer, posts[1].id, false);
  const mine = await promotionPolicy(posts, viewer);
  expect([...mine.demoted]).toEqual([posts[2].id]);
  expect(mine.suppressed.size).toBe(0);
  const theirs = await promotionPolicy(posts, crypto.randomUUID());
  expect(theirs.demoted.size).toBe(0);
  await campaignFeedback(viewer, posts[1].id, true);
  const undone = await promotionPolicy(posts, viewer);
  expect(undone.demoted.size).toBe(0);
});
test("a commercial publisher's ordinary posts and a new publisher sharing its domain stay visible", async () => {
  const author = crypto.randomUUID();
  const offers = Array.from({ length: 8 }, (_, n) => post(author, n));
  const ordinary = { ...post(author, 99), content: "A family photo" };
  const peer = post(crypto.randomUUID(), 100);
  await recordPromotionObservations([
    ...offers.map((item) => ({ post: item, model: sales })),
    { post: ordinary, model: null },
    { post: peer, model: null },
  ]);
  const result = await promotionPolicy([ordinary, peer]);
  expect(result.suppressed.size + result.demoted.size).toBe(0);
});

test("independent sellers and repeated offers demote only current pitches", async () => {
  const host = `${crypto.randomUUID()}.test`;
  const item = (author: string, n: number) => ({
    ...post(author, n),
    content: `Shop our new designs ${n} https://${host}/shop`,
  });
  const sellers = Array.from({ length: 5 }, () => item(crypto.randomUUID(), 1));
  const publisher = crypto.randomUUID();
  const series = [1, 2, 3].map((n) => item(publisher, n));
  const ordinary = {
    ...item(publisher, 4),
    content: `Sharing a photograph https://${host}/shop`,
  };
  await recordPromotionObservations([
    ...sellers.map((entry) => ({ post: entry, model: sales })),
    ...[...series, ordinary].map((entry) => ({ post: entry, model: null })),
  ]);
  const result = await promotionPolicy([...series, ordinary]);
  expect([...result.demoted]).toEqual([series[2].id]);
  expect(result.suppressed.size).toBe(0);
});

test("retain native and external decisions for the full lookback without extending ordinary external observations", async () => {
  const native = post(crypto.randomUUID(), 1);
  const external = {
    id: crypto.randomUUID(),
    author: { id: crypto.randomUUID() },
    text: native.content,
  };
  const unclassified = { ...external, id: crypto.randomUUID() };
  await recordPromotionObservations([
    { post: native, model: sales },
    { post: external, model: sales },
    { post: unclassified, model: null },
  ]);
  const ttls = await Promise.all(
    [native, external].map((item) => cacheRedis.ttl(promotionDecisionKey(item)))
  );
  expect(Math.min(...ttls)).toBeGreaterThan(93 * 86_400 - 5);
  expect(
    await cacheRedis.ttl(promotionDecisionKey(unclassified))
  ).toBeLessThanOrEqual(7 * 86_400);
});

test("batch decisions are revision-specific, stable across attachment ordering and merge with later CLEF evidence", async () => {
  const link = {
    url: "https://example.test/services",
    title: "Consultancy services",
  };
  const offer = {
    ...post(crypto.randomUUID(), 1),
    content: "We provide maintenance services. Contact us today!",
    embeds: [link],
    attachments: [{ id: "a" }, { id: "b" }],
  };
  const amended = {
    ...offer,
    embeds: [{ ...link, title: "Engineering guide" }],
  };
  const review = {
    ...offer,
    id: crypto.randomUUID(),
    content: "A guide to maintenance",
  };
  await recordPromotionObservations([
    { post: offer, model: null, evidence: "service_offer" },
    { post: review, model: null, evidence: "merchant_preview" },
  ]);
  const reordered = { ...offer, attachments: offer.attachments.toReversed() };
  await recordPromotionObservations([{ post: reordered, model: null }]);
  const result = await promotionPolicy([review, reordered]);
  expect([...result.suppressed]).toEqual([offer.id]);
  const changed = await promotionPolicy([
    amended,
    { ...offer, attachments: [{ id: "a" }] },
  ]);
  expect(changed.suppressed.size).toBe(0);
  await recordPromotionObservations([
    { post: offer, model: { ...sales, editorial: 0.92 } },
  ]);
  const reconsidered = await promotionPolicy([offer]);
  expect(reconsidered.suppressed.size).toBe(0);
});

test("public story batches coalesce revisions and recover from an expired lease", async () => {
  // The full runner shares disposable Redis with earlier World feed fixtures.
  await cacheRedis.del("promotion:v2:world");
  const story = {
    id: `world:${crypto.randomUUID()}`,
    userId: "world:news",
    content: "We offer design services. Contact us today!",
    externalLink: {
      url: "https://studio.test/article",
      title: "Design company",
    },
  };
  await enqueueWorldPromotions([story, story, { ...story, id: "asm:no" }]);
  const jobs = await claimWorldPromotions();
  expect(jobs).toHaveLength(1);
  expect(await claimWorldPromotions()).toHaveLength(0);
  const payload = JSON.stringify(jobs[0].post);
  await cacheRedis.zadd("promotion:v2:world", 0, payload);
  expect(await jobs[0].ack()).toBe(0);
  const next = await claimWorldPromotions();
  expect(next).toHaveLength(1);
  await recordPromotionObservations([
    { post: next[0].post, model: null, evidence: "service_offer" },
  ]);
  expect(await next[0].ack()).toBe(1);
  await enqueueWorldPromotions([story]);
  expect(await claimWorldPromotions()).toHaveLength(0);
  const result = await promotionPolicy([story]);
  expect(result.suppressed.has(story.id)).toBe(true);
});

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

// These fixtures use the deployed v1 tuple independently of the new identity builder.
function deployedKey(
  id: string,
  author: string,
  revision: string | null,
  text: string,
  media: string[]
) {
  const tuple = [hash(author), revision, text, "", null, media];
  return `promotion:v1:post:${hash(id)}:${hash(JSON.stringify(tuple))}`;
}

test("a native image classified before rollout stays suppressed only for its exact revision", async () => {
  const image = { id: crypto.randomUUID() };
  const item = {
    id: crypto.randomUUID(),
    userId: crypto.randomUUID(),
    content: "",
    attachments: [image],
  };
  const key = deployedKey(item.id, `asm:${item.userId}`, null, "", [image.id]);
  await cacheRedis.set(key, JSON.stringify({ model: sales }), "EX", 3600);
  const policy = await promotionPolicy([item]);
  expect(policy.suppressed.has(item.id)).toBe(true);
  expect(await cacheRedis.ttl(key)).toBeLessThanOrEqual(3600);
  expect(await cacheRedis.get(promotionDecisionKey(item))).toBeNull();
  const changed = await promotionPolicy([
    { ...item, content: "A different caption" },
    { ...item, userId: crypto.randomUUID() },
    { ...item, attachments: [{ id: "replacement" }] },
    { ...item, attachments: [image, { id: "extra" }] },
    {
      ...item,
      embeds: [{ url: "https://new.test/story", title: "New story" }],
    },
  ]);
  expect(changed.suppressed.size).toBe(0);
  await recordPromotionObservations([{ post: item, model: null }]);
  const observed = await promotionPolicy([item]);
  expect(observed.suppressed.has(item.id)).toBe(true);
  await recordPromotionObservations([
    { post: item, model: { ...sales, editorial: 0.98 } },
  ]);
  const reconsidered = await promotionPolicy([item]);
  expect(reconsidered.suppressed.size).toBe(0);
});

test("legacy Bluesky scores remain scoped to their revision and expire independently of observations", async () => {
  const item = {
    id: crypto.randomUUID(),
    author: { id: crypto.randomUUID() },
    revision: "cid-one",
    text: "",
    media: [{ url: "https://media.test/a" }],
  };
  const key = deployedKey(
    item.id,
    `bsky:${item.author.id}`,
    item.revision,
    "",
    [item.media[0].url]
  );
  const viewer = crypto.randomUUID();
  const native = post(crypto.randomUUID(), 4);
  await recordPromotionObservations([
    { post: item, model: null },
    { post: native, model: sales },
  ]);
  await cacheRedis.set(key, JSON.stringify({ model: sales }), "EX", 1800);
  const policy = await promotionPolicy([native, item], viewer);
  expect([...policy.suppressed]).toEqual([native.id, item.id]);
  const revised = await promotionPolicy([{ ...item, revision: "cid-two" }]);
  expect(revised.suppressed.size).toBe(0);
  await cacheRedis.del(key);
  const expired = await promotionPolicy([item]);
  expect(expired.suppressed.size).toBe(0);
});

test("partial observations retain confirmed offers until superseded by new evidence", async () => {
  const item = {
    id: crypto.randomUUID(),
    userId: crypto.randomUUID(),
    content: "Maintenance services",
    embeds: [{ url: "https://studio.test/contact", title: "Maintenance" }],
  };
  const offers = `promotion:v1:offers:${hash(`asm:${item.userId}`)}`;
  await recordPromotionObservations([
    { post: item, model: null, evidence: "service_offer" },
  ]);
  expect(await cacheRedis.zcard(offers)).toBe(1);
  await recordPromotionObservations([{ post: item, model: null }]);
  expect(await cacheRedis.zcard(offers)).toBe(1);
  await recordPromotionObservations([
    { post: item, model: { ...sales, commercial: 0.1 } },
  ]);
  expect(await cacheRedis.zcard(offers)).toBe(1);
  await recordPromotionObservations([
    { post: item, model: null, evidence: "commentary" },
  ]);
  expect(await cacheRedis.zcard(offers)).toBe(0);
  await recordPromotionObservations([
    { post: item, model: { ...sales, editorial: 0.95 } },
  ]);
  await recordPromotionObservations([
    { post: item, model: null, evidence: "service_offer" },
  ]);
  expect(await cacheRedis.zcard(offers)).toBe(0);
  await recordPromotionObservations([
    {
      post: item,
      model: sales,
      evidence: "service_offer",
      fillMissingOnly: true,
    },
  ]);
  expect(await cacheRedis.zcard(offers)).toBe(0);
  const retained = await promotionPolicy([item]);
  expect(retained.suppressed.size).toBe(0);
});

test("a v1 native image score binds to the hydrated preview and survives text-only backfill", async () => {
  const image = { id: crypto.randomUUID() };
  const item = {
    id: crypto.randomUUID(),
    userId: crypto.randomUUID(),
    content: "",
    attachments: [image],
    embeds: [{ url: "https://studio.test/work", title: "Our portfolio" }],
  };
  const key = deployedKey(item.id, `asm:${item.userId}`, null, "", [image.id]);
  await cacheRedis.set(key, JSON.stringify({ model: sales }), "EX", 1800);
  const initial = await promotionPolicy([item]);
  expect(initial.suppressed.has(item.id)).toBe(true);
  await recordPromotionObservations([
    { post: item, model: null, evidence: "insufficient" },
  ]);
  const backfilled = await promotionPolicy([item]);
  expect(backfilled.suppressed.has(item.id)).toBe(true);
  const edited = { ...item, embeds: [{ ...item.embeds[0], title: "Review" }] };
  const changed = await promotionPolicy([edited]);
  expect(changed.suppressed.size).toBe(0);
  expect(await cacheRedis.pttl(`${key}:bound`)).toBeLessThanOrEqual(1_800_000);
  await cacheRedis.del(key);
  const expired = await promotionPolicy([item]);
  expect(expired.suppressed.size).toBe(0);
});

test("immutable World revisions still recheck current decisions and mutable preview changes", async () => {
  const story = Object.freeze({
    id: `world:${crypto.randomUUID()}`,
    userId: "world:news",
    content: "Field report from the new studio",
    externalLink: Object.freeze({
      url: "https://studio.test/article",
      title: "Inside the studio",
    }),
  });
  const preview: { url: string; title: string } = { ...story.externalLink };
  const mutable = Object.freeze({ ...story, externalLink: preview });
  const key = promotionDecisionKey(story);
  try {
    const first = await promotionPolicy([story, mutable]);
    expect(first.suppressed.size).toBe(0);
    await recordPromotionObservations([
      { post: story, model: null, evidence: "service_offer" },
    ]);
    const withheld = await promotionPolicy([story]);
    expect([...withheld.suppressed]).toEqual([story.id]);
    const previous = await promotionPolicy([mutable]);
    expect(previous.suppressed.has(story.id)).toBe(true);
    preview.url = "https://studio.test/different";
    const edited = await promotionPolicy([mutable]);
    expect(edited.suppressed.size).toBe(0);
    await cacheRedis.del(key);
    const expired = await promotionPolicy([story]);
    expect(expired.suppressed.size).toBe(0);
  } finally {
    await cacheRedis.del(key);
  }
});

test("World checks a bounded group in one command and retries incompatible key slots individually", async () => {
  const posts = Array.from({ length: 8 }, (_, index) =>
    Object.freeze({
      id: `world:${crypto.randomUUID()}`,
      userId: "world:news",
      content: `A regional story about science ${index}`,
      externalLink: Object.freeze({
        url: `https://studio.test/${index}`,
        title: "Inside the studio",
      }),
    })
  );
  const [offer] = posts.slice(3);
  const cacheRead = spyOn(getCacheRedisClient(), "mget");
  try {
    await recordPromotionObservations([
      { post: offer, model: null, evidence: "service_offer" },
    ]);
    const first = await promotionPolicy(posts, "reader");
    expect([...first.suppressed]).toEqual([offer.id]);
    expect(cacheRead).toHaveBeenCalledTimes(1);
    expect(cacheRead).toHaveBeenCalledWith(...posts.map(promotionDecisionKey));
    cacheRead.mockRejectedValueOnce(
      new Error("CROSSSLOT Keys in request don't hash to the same slot")
    );
    const fallback = await promotionPolicy(posts.toReversed(), "reader");
    expect([...fallback.suppressed]).toEqual([offer.id]);
    expect(cacheRead).toHaveBeenCalledTimes(2);
    await cacheRedis.del(promotionDecisionKey(offer));
    const visible = await promotionPolicy(posts, "reader");
    expect(visible.suppressed.size).toBe(0);
  } finally {
    cacheRead.mockRestore();
    await cacheRedis.del(promotionDecisionKey(offer));
  }
});

test("frozen World inputs never share a reader's campaign dismissals", async () => {
  const author = crypto.randomUUID();
  const reader = crypto.randomUUID();
  const posts = [1, 2, 3].map((index) =>
    Object.freeze({
      ...post(author, index),
      id: `world:${crypto.randomUUID()}`,
      userId: `world:${author}`,
    })
  );
  await recordPromotionObservations(
    posts.map((item) => ({ post: item, model: null }))
  );
  const initial = await promotionPolicy(posts, reader);
  expect(initial.demoted.size).toBe(0);
  await campaignFeedback(reader, posts[0].id, false);
  await campaignFeedback(reader, posts[1].id, false);
  const personal = await promotionPolicy(posts, reader);
  expect([...personal.demoted]).toEqual([posts[2].id]);
  const unrelated = await promotionPolicy(posts, crypto.randomUUID());
  expect(unrelated.demoted.size).toBe(0);
  await campaignFeedback(reader, posts[1].id, true);
  const restored = await promotionPolicy(posts, reader);
  expect(restored.demoted.size).toBe(0);
});
