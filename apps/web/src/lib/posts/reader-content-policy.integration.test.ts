import { afterAll, expect, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import { commentsForReader } from "./reader-content-policy";

const users = disposableUsers("Reader content policy tests");
const tables = prisma.orm.public;
afterAll(async () => {
  await users.clean();
  await closePrisma();
});

test("unsafe comment text or classified attachments become placeholders while safe replies retain structure", async () => {
  const userId = await users.create();
  const post = await tables.Posts.create({ content: "Thread", userId });
  const [image, text] = await tables.Comments.createAll(
    ["A clip", "#hentai"].map((content) => ({
      content,
      postId: post.id,
      userId,
    }))
  );
  const reply = await tables.Comments.create({
    content: "A safe reply",
    parentId: text.id,
    postId: post.id,
    userId,
  });
  await tables.PostMedia.create({
    _type: "IMAGE",
    commentId: image.id,
    safety: { explicit: true },
    status: "READY",
    url: "",
    userId,
  });
  const comments = [{ ...image, attachments: [{ id: "hidden" }] }, text, reply];
  expect(await commentsForReader(comments, false)).toEqual([
    { ...image, content: "", deleted: true, attachments: [] },
    { ...text, content: "", deleted: true },
    reply,
  ]);
  expect(await commentsForReader(comments, true)).toEqual(comments);
});
