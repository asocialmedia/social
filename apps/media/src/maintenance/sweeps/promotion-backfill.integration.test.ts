import { afterAll, expect, mock, test } from "bun:test";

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
mock.module("../../analyze/classification/promotion", () => ({
  classifyPromotions: (posts: PromotionCandidate[]) =>
    new Map(
      posts
        .filter((post) => post.userId === userId)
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

test("public article backfill ignores moderated posts, matches hydrated attachments and skips completed revisions", async () => {
  await prisma.orm.public.Users.create({
    id: userId,
    email: `${userId}@example.test`,
    username: userId,
    displayName: "Article test",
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
