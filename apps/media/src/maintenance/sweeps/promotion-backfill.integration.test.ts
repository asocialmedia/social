import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import {
  cacheRedis,
  closePrisma,
  getPostDataQuery,
  mapPostData,
  prisma,
  promotionPolicy,
} from "@asm/db";
import type { PromotionCandidate } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Use disposable PostgreSQL and Redis");
}

const userId = crypto.randomUUID();
const postId = `00000000-${crypto.randomUUID().slice(9)}`;
const classified: string[] = [];
let unavailable: string | undefined;
const { promotionInput } =
  await import("../../analyze/classification/promotion");
mock.module("../../analyze/classification/promotion", () => ({
  promotionInput,
  classifyPromotions: (posts: PromotionCandidate[]) =>
    new Map(
      posts
        .filter((post) => post.userId === userId && post.id !== unavailable)
        .map((post) => {
          classified.push(post.id);
          return [post, "service_offer"];
        })
    ),
}));
const { promotionBackfill } = await import("./promotion-backfill");

afterAll(async () => {
  await prisma.orm.public.PostMedia.where({ postId }).deleteAndCount();
  await prisma.orm.public.Posts.where({ userId }).deleteAndCount();
  await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
  await cacheRedis.del("promotion:v2:backfill");
  await closePrisma();
  cacheRedis.disconnect();
});

beforeAll(async () => {
  await prisma.orm.public.Users.create({
    id: userId,
    email: `${userId}@example.test`,
    username: userId,
    displayName: "Article test",
  });
});
const fields = {
  userId,
  content: "We provide tailored services. Contact us today!",
  embeds: [
    {
      type: "link",
      title: "Consultancy services",
      url: "https://consulting.example/",
    },
  ],
};

test("public article backfill ignores moderated posts, matches hydrated attachments and skips completed revisions", async () => {
  await prisma.orm.public.Posts.create({ ...fields, id: postId });
  await prisma.orm.public.Posts.create({
    ...fields,
    id: `00000000-${crypto.randomUUID().slice(9)}`,
    moderated: true,
  });
  await Promise.all(
    [1, 2].map((index) =>
      prisma.orm.public.PostMedia.create({
        _type: "IMAGE",
        height: 100,
        id: crypto.randomUUID(),
        mimeType: "image/png",
        postId,
        status: "READY",
        url: `https://images.example/${index}.png`,
        userId,
        width: 100,
      })
    )
  );
  await cacheRedis.del("promotion:v2:backfill");
  await promotionBackfill();
  await cacheRedis.del("promotion:v2:backfill");
  await promotionBackfill();
  expect(classified).toEqual([postId]);
  const hydrated = await getPostDataQuery(prisma.orm, "")
    .where({ id: postId })
    .first();
  if (!hydrated) {
    throw new Error("Missing article");
  }
  const result = await promotionPolicy([mapPostData(hydrated)]);
  expect(result.suppressed.has(postId)).toBe(true);
});

test("a partial page retains the cursor, reuses successes and skips redacted inputs", async () => {
  const cursorKey = "promotion:v2:backfill";
  const ids = Array.from(
    { length: 32 },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`
  );
  await Promise.all(
    ids.map((id, index) =>
      prisma.orm.public.Posts.create({
        ...fields,
        id,
        content: index === 0 ? "studio.example/contact" : fields.content,
      })
    )
  );
  await cacheRedis.del(cursorKey);
  classified.length = 0;
  unavailable = ids.at(30);
  await promotionBackfill();
  expect(classified).toHaveLength(30);
  expect(await cacheRedis.get(cursorKey)).toBeNull();
  unavailable = undefined;
  await promotionBackfill();
  expect(classified).toHaveLength(31);
  expect(classified.at(-1)).toBe(ids[30]);
  expect(await cacheRedis.get(cursorKey)).toBe(ids[31]);
});
