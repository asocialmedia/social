import { expect, test } from "bun:test";

import { createLemmySource } from "./lemmy-source";

const context = { signal: new AbortController().signal };
const live = { deleted: false, removed: false };
const community = {
  ...live,
  id: 10,
  ap_id: "https://example.org/c/technology",
  name: "technology",
  visibility: "public",
  nsfw: false,
};
const creator = {
  id: 5,
  deleted: false,
  ap_id: "https://example.org/u/author",
  name: "author",
};
const shared = { ...live, creator_id: 5, published_at: "2026-01-01T00:00:00Z" };
const post = {
  ...shared,
  id: 17,
  community_id: 10,
  ap_id: "https://example.org/post/2",
  name: "Science",
  nsfw: true,
  comments: 3,
  thumbnail_url: "https://example.org/photo.jpg",
};
const view = {
  community,
  post,
  creator,
  creator_banned: false,
  creator_banned_from_community: false,
};
function comment(id: number, path: string, content: string) {
  return {
    ...view,
    comment: {
      ...shared,
      post_id: 17,
      id,
      path,
      content,
      ap_id: `https://example.org/comment/${id}`,
    },
  };
}
test("viewer blocks, topic choices and the 18+ switch apply to the same public records and signed media", async () => {
  const secret = crypto.randomUUID();
  let showExplicitContent = true;
  const hidden = new Set<string>();
  const avoidedTopics: string[] = [];
  let mismatch = false;
  const source = () =>
    createLemmySource(
      {
        showExplicitContent,
        avoidedTopics,
        hidden: () => Promise.resolve(hidden),
        withdraw: () => Promise.resolve(),
      },
      secret,
      (_seed, query) => {
        switch (query.kind) {
          case "directory": {
            return Promise.resolve({ items: [{ community }] });
          }
          case "curated": {
            return Promise.resolve(null);
          }
          case "community": {
            return Promise.resolve({ community_view: { community } });
          }
          case "posts": {
            return Promise.resolve({ items: [view] });
          }
          case "post": {
            return Promise.resolve({
              community_view: { community },
              post_view: mismatch
                ? {
                    ...view,
                    post: { ...post, ap_id: "https://example.org/post/3" },
                  }
                : view,
            });
          }
          case "comments": {
            return Promise.resolve({
              items: [
                comment(1, "0.1", "tennis"),
                comment(2, "0.1.2", "child"),
                comment(3, "0.3", "unrelated"),
              ],
            });
          }
          default: {
            throw new Error("Invalid reader operation");
          }
        }
      }
    );
  const reader = source();
  expect(reader.capabilities).toEqual({
    discovery: true,
    lookup: true,
    mediaProxy: true,
    oauth: false,
    thread: true,
    write: false,
  });
  const directory = await reader.discover(undefined, context);
  const [group] = directory.items;
  if (group?.kind !== "community") {
    throw new Error("Missing community");
  }
  const query = { community: group.community.ref, sort: "active" } as const;
  const feed = await reader.discover(query, context);
  const [story] = feed.items;
  if (story?.kind !== "post") {
    throw new Error("Missing story");
  }
  const { ref } = story.post;
  const params = new URL(
    reader.mediaProxy(story, 0) ?? "",
    "https://example.org"
  ).searchParams;
  expect(await reader.resolveMedia(params, context)).toMatchObject({
    url: post.thumbnail_url,
  });
  showExplicitContent = false;
  expect(await source().discover(query, context)).toMatchObject({ items: [] });
  expect(await source().thread(ref, context)).toMatchObject({ post: null });
  expect(await source().resolveMedia(params, context)).toBeNull();
  showExplicitContent = true;
  hidden.add(creator.ap_id);
  expect(await source().lookup(ref, context)).toBeNull();
  expect(await source().resolveMedia(params, context)).toBeNull();
  hidden.clear();
  avoidedTopics.push("tennis");
  const thread = await source().thread(ref, context);
  expect(thread.partial).toBe(true);
  expect(thread.replies.map((item) => item.comment.body)).toEqual([
    "unrelated",
  ]);
  avoidedTopics.length = 0;
  hidden.add("https://example.org/comment/1");
  const moderated = await source().thread(ref, context);
  expect(moderated.replies.map((item) => item.comment.body)).toEqual([
    "unrelated",
  ]);
  mismatch = true;
  expect(await source().lookup(ref, context)).toBeNull();
});
