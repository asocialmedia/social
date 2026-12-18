import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  recordPromotionObservations,
  promotionPolicy,
  campaignFeedback,
} from "./promotion-policy";
import { cacheRedis } from "./redis";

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
  content: `Shop our new designs today ${n} https://studio.test/shop`,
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

const decisionTtl = async (id: string) => {
  const hash = createHash("sha256").update(id).digest("hex");
  const [key] = await cacheRedis.keys(`promotion:v1:post:${hash}:*`);
  return cacheRedis.ttl(key);
};

test("native promotion decisions last through classification while external decisions expire in a week", async () => {
  const native = post(crypto.randomUUID(), 1);
  const external = {
    id: crypto.randomUUID(),
    author: { id: crypto.randomUUID() },
    text: native.content,
  };
  await recordPromotionObservations([
    { post: native, model: sales },
    { post: external, model: sales },
  ]);
  expect(await decisionTtl(native.id)).toBeGreaterThanOrEqual(30 * 86_400 - 5);
  expect(await decisionTtl(external.id)).toBeLessThanOrEqual(7 * 86_400);
  expect(await decisionTtl(external.id)).toBeGreaterThan(7 * 86_400 - 5);
});
