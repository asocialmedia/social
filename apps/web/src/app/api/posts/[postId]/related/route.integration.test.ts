import { afterAll, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Related posts tests");
const tables = prisma.orm.public;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => null,
}));
const { GET } = await import("./route");

afterAll(async () => {
  try {
    await users.clean();
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

function call(postId: string) {
  return GET(new Request(`http://localhost/api/posts/${postId}/related`), {
    params: Promise.resolve({ postId }),
  });
}

test("hides a moderated origin through the same 404 as a missing post", async () => {
  const userId = await users.create();
  const hidden = await tables.Posts.create({
    content: "Moderated post",
    moderated: true,
    userId,
  });
  const responses = await Promise.all([
    call(hidden.id),
    call(crypto.randomUUID()),
  ]);
  expect(responses.map(({ status }) => status)).toEqual([404, 404]);
  expect(
    await Promise.all(responses.map((response) => response.json()))
  ).toEqual([{ error: "Post not found" }, { error: "Post not found" }]);
});

test("ranks persisted semantic matches and excludes unreadable candidates", async () => {
  const userId = await users.create();
  const keyword = `related${crypto.randomUUID().slice(0, 8)}`;
  const origin = await tables.Posts.create({
    content: "Original post",
    semanticTags: [keyword],
    userId,
  });
  const [match, unrelated, hidden, gust, reply, explicit] =
    await tables.Posts.createAll([
      { content: "Related post", semanticTags: [keyword], userId },
      { content: "Unrelated post", userId },
      {
        content: "Moderated match",
        moderated: true,
        semanticTags: [keyword],
        userId,
      },
      { content: "Gust match", isGust: true, semanticTags: [keyword], userId },
      {
        content: "Reply match",
        rootPostId: origin.id,
        semanticTags: [keyword],
        userId,
      },
      {
        content: "Explicit match",
        explicitContent: true,
        semanticTags: [keyword],
        userId,
      },
    ]);
  const response = await call(origin.id);
  expect(response.status).toBe(200);
  const { posts } = (await response.json()) as { posts: { id: string }[] };
  expect(posts[0]?.id).toBe(match.id);
  const ids = posts.map(({ id }) => id);
  expect(ids).toContain(unrelated.id);
  expect(
    ids.filter((id) =>
      [origin, hidden, gust, reply, explicit].some((post) => post.id === id)
    )
  ).toEqual([]);
});
