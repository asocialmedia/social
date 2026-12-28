import { expect, test } from "bun:test";

import {
  lemmyCurated,
  lemmySeeds,
  lemmyUrl,
  parseLemmyComments,
  parseLemmyCommunity,
  parseLemmyDirectory,
  parseLemmyPost,
  parseLemmyPosts,
} from "./lemmy-reader";

const communityId = "https://fedia.io/m/fedia";
const postId = "https://piefed.social/post/847";
const published = "2026-05-04T01:02:03.411312Z";
const user = { id: 35, name: "reader", deleted: false };
const creator = { ...user, ap_id: "https://piefed.social/u/reader" };
const live = { deleted: false, removed: false };
const common = {
  ...live,
  id: 74,
  name: "fedia",
  nsfw: false,
};
const community = {
  ...common,
  title: "Community news",
  ap_id: communityId,
  sidebar: "Read the **rules**",
  visibility: "public",
  subscribers: 24,
  posts: 34,
  users_active_month: 12,
};
const post = {
  ...live,
  id: 832,
  creator_id: user.id,
  community_id: common.id,
  ap_id: postId,
  published_at: published,
  nsfw: false,
  name: "New articles",
  url: "https://piefed.social/photo.webp",
  score: -10,
  comments: 3,
};
const view = {
  creator_banned: false,
  creator_banned_from_community: false,
  creator,
  community,
  post,
};
const legacyCommunity = {
  ...common,
  visibility: "Public",
  actor_id: communityId,
  description: "Details",
};
const legacyCommunityView = {
  community: legacyCommunity,
  counts: { users_active_month: 33, subscribers: 50, posts: 42 },
};
const legacy = {
  creator_banned_from_community: false,
  creator: { ...user, actor_id: creator.ap_id, banned: false },
  post: {
    ...post,
    published,
    published_at: undefined,
    score: undefined,
    comments: undefined,
  },
  community: legacyCommunity,
  counts: { score: 82, comments: 2 },
};

test("fixed public hosts, bounded queries and v4/v3 wire formats", () => {
  const [primary, backup] = lemmySeeds;
  const url = (version: 3 | 4, query: Parameters<typeof lemmyUrl>[2]) =>
    new URL(lemmyUrl(primary, version, query));
  const discover = { kind: "directory" } as const;
  expect(url(3, discover).searchParams.get("sort")).toBe("TopMonth");
  expect(url(4, discover).searchParams.get("sort")).toBe("active_monthly");
  expect(new URL(lemmyUrl(backup, 4, discover)).searchParams.get("sort")).toBe(
    "subscribers"
  );
  expect(() => lemmyUrl(`${primary}@localhost`, 4, discover)).toThrow();
  expect(() =>
    lemmyUrl(backup, 4, { kind: "curated", name: lemmyCurated[0] })
  ).toThrow();
  expect(() => url(4, { kind: "community", id: 0 })).toThrow();
  expect(
    url(4, { kind: "curated", name: lemmyCurated[2] }).searchParams.get("name")
  ).toBe("fediverse@piefed.social");
  expect(url(3, { kind: "post", id: 22 }).pathname).toBe("/api/v3/post");
  const comments = url(4, { kind: "comments", id: 1 });
  expect(comments.pathname).toBe("/api/v4/comment/list");
  expect(Object.fromEntries(comments.searchParams)).toEqual({
    type_: "all",
    sort: "hot",
    post_id: "1",
    limit: "50",
  });
  const query = {
    kind: "posts",
    id: 22,
    sort: "top",
    cursor: "P1&sort=new",
  } as const;
  expect(url(3, query).searchParams.get("sort")).toBe("TopAll");
  expect(Object.fromEntries(url(4, query).searchParams)).toEqual({
    type_: "all",
    community_id: "22",
    sort: "top",
    limit: "20",
    show_nsfw: "true",
    page_cursor: query.cursor,
  });
});

test("v4 items and v3 named listings use the same canonical identity despite different numeric IDs", () => {
  const directory = parseLemmyDirectory({
    items: [
      { community },
      { community: { ...community, id: 498 } },
      {
        community: {
          ...community,
          ap_id: "https://piefed.social/c/music",
          name: "music",
          title: "Music",
        },
      },
    ],
  });
  expect(directory).toHaveLength(2);
  expect(directory[0]).toMatchObject({
    id: communityId,
    ref: "74",
    handle: "!fedia@fedia.io",
    description: community.sidebar,
    activeMonthly: 12,
    posts: 34,
    subscribers: 24,
  });
  expect(directory[1]?.category).toBe("music");
  const v3 = parseLemmyDirectory({ communities: [legacyCommunityView] });
  expect(v3[0]).toMatchObject({
    id: communityId,
    description: "Details",
    activeMonthly: 33,
    posts: 42,
    subscribers: 50,
  });
  const v3Post = parseLemmyPost({
    post_view: legacy,
    community_view: legacyCommunityView,
  });
  expect(v3Post?.post).toMatchObject({
    id: postId,
    published,
    score: 82,
    comments: 2,
    author: "@reader@piefed.social",
    authorId: creator.ap_id,
  });
  const v4Post = parseLemmyPost({
    post_view: view,
    community_view: { community },
  });
  expect(v4Post?.post).toMatchObject({
    id: postId,
    published,
    score: -10,
    comments: 3,
    image: post.url,
    url: null,
    authorId: creator.ap_id,
  });
  const page = parseLemmyPosts(
    {
      items: [view, { ...view, post: { ...post, id: 122 } }],
      next_page: "opaque",
    },
    communityId
  );
  expect(page.posts).toHaveLength(1);
  expect(page.posts.at(0)).toEqual(v4Post?.post);
  expect(page.nextCursor).toBe("opaque");
});

test("hidden communities, mismatched parent records and missing safety metadata are discarded", () => {
  for (const fields of [
    { visibility: "private" },
    { visibility: "LocalOnly" },
    { visibility: undefined },
    { visibility: "unlisted" },
    { hidden: true },
    { deleted: true },
    { removed: true },
    { local_removed: true },
    { nsfw: undefined },
    { ap_id: undefined },
    { ap_id: "https://127.0.0.1/community" },
  ]) {
    const restricted = { ...community, ...fields };
    expect(
      parseLemmyCommunity({ community_view: { community: restricted } })
    ).toBeNull();
    expect(
      parseLemmyPosts(
        { items: [{ ...view, community: restricted }] },
        communityId
      ).posts
    ).toEqual([]);
  }
  expect(
    parseLemmyPosts({ posts: [legacy] }, "https://other.example/c/name").posts
  ).toEqual([]);
  expect(
    parseLemmyPost({
      post_view: view,
      community_view: { community: { ...community, id: 1000 } },
    })
  ).toBeNull();
  expect(
    parseLemmyPost({
      post_view: view,
      community_view: { community: { ...community, nsfw: true } },
    })
  ).toBeNull();
  expect(() => parseLemmyPost({})).toThrow();
  expect(() => parseLemmyDirectory({ error: "unavailable" })).toThrow();
  expect(() => parseLemmyComments(null, postId)).toThrow();
});

test("deleted, banned and removed authors or content cannot surface in posts or comments", () => {
  const comment = reply(1, "0.1");
  for (const blocked of [
    { creator_banned: true },
    { creator_banned_from_community: true },
    { creator_blocked: true },
    { creator: { ...creator, banned: true } },
    { creator: { ...creator, deleted: true } },
    { creator_banned: undefined },
    { creator: { ...creator, id: 1 } },
    { creator: { ...creator, ap_id: undefined } },
    { creator: { ...creator, ap_id: "https://192.168.0.1/users/reader" } },
    { post: { ...post, removed: true } },
    { post: { ...post, deleted: true } },
    { post: { ...post, federation_pending: true } },
  ]) {
    expect(
      parseLemmyPost({
        post_view: { ...view, ...blocked },
        community_view: { community },
      })
    ).toBeNull();
    expect(
      parseLemmyComments({ items: [{ ...comment, ...blocked }] }, postId, true)
    ).toEqual([]);
  }
  expect(
    parseLemmyPosts(
      { posts: [{ ...legacy, creator: { ...legacy.creator, banned: true } }] },
      communityId
    ).posts
  ).toEqual([]);
});

test("explicit labels are preserved for viewer checks, unsafe link and image fields are stripped", () => {
  const marked = parseLemmyCommunity({
    community_view: {
      community: {
        ...community,
        nsfw: true,
        icon: "data:image/webp;base64,bad",
        banner: "http://inside.local/banner",
      },
    },
  });
  expect(marked).toMatchObject({
    nsfw: true,
    category: "adult",
    icon: null,
    banner: null,
  });
  for (const fields of [
    { nsfw: true },
    { body: "NSFW" },
    { embed_description: "18+ only" },
  ]) {
    const raw = {
      ...post,
      ...fields,
      url: "https://user:pass@host.example/post",
      thumbnail_url: "https://192.168.1.10/image",
    };
    expect(
      parseLemmyPosts({ items: [{ ...view, post: raw }] }, communityId).posts[0]
    ).toMatchObject({ nsfw: true, image: null, url: null });
  }
});

test("direct media stays on the guarded path while article links retain their own preview", () => {
  const url = "https://example.org/asset";
  const thumbnail = "https://example.org/thumb.jpeg";
  const card = (fields: {
    url?: string;
    thumbnail_url?: string;
    url_content_type?: string;
  }) =>
    parseLemmyPost({
      post_view: {
        ...view,
        post: { ...post, url, embed_title: "A title", ...fields },
      },
      community_view: { community },
    })?.post;
  expect(card({ url_content_type: "IMAGE/JPEG; charset=utf-8" })).toMatchObject(
    {
      id: postId,
      url: null,
      image: url,
      linkTitle: null,
    }
  );
  expect(card({ url: `${url}.WEBP?size=500` })).toMatchObject({
    id: postId,
    url: null,
    image: `${url}.WEBP?size=500`,
  });
  for (const fields of [
    { url_content_type: "video/mp4" },
    { url_content_type: "audio/ogg" },
    { url: "https://example.org/video.mp4#start" },
    { url: postId },
    { url: thumbnail },
  ]) {
    expect(card({ ...fields, thumbnail_url: thumbnail })).toMatchObject({
      id: postId,
      url: null,
      image: thumbnail,
      linkTitle: null,
    });
  }
  expect(
    card({ url_content_type: "text/html", thumbnail_url: thumbnail })
  ).toMatchObject({
    id: postId,
    url,
    image: thumbnail,
    linkTitle: "A title",
  });
  expect(card({ thumbnail_url: postId })).toMatchObject({
    id: postId,
    url,
    image: null,
  });
  expect(card({ url_content_type: "video/webm" })).toMatchObject({
    url: null,
    image: null,
  });
});

function reply(id: number, path: string) {
  return {
    ...view,
    comment: {
      ...live,
      id,
      path,
      creator_id: creator.id,
      post_id: post.id,
      content: `Reply ${id}`,
      score: 1,
      published_at: published,
      ap_id: `https://piefed.social/comment/${id}`,
    },
  };
}

test("reconstructs only complete branches, caps depth and length, and skips malformed paths and duplicates", () => {
  const removed = reply(5, "0.5");
  const explicit = reply(8, "0.8");
  const items = [
    reply(2, "0.1.2"),
    reply(4, "0.4"),
    reply(1, "0.1"),
    reply(3, "0.1.2.3"),
    reply(1, "0.1"),
    { ...removed, comment: { ...removed.comment, removed: true } },
    reply(6, "0.5.6"),
    reply(7, "0.9"),
    { ...explicit, comment: { ...explicit.comment, content: "NSFW" } },
    reply(10, "0.1.2.3.7.8.9.10"),
  ];
  expect(
    parseLemmyComments({ items }, postId).map(({ body, depth }) => [
      body,
      depth,
    ])
  ).toEqual([
    ["Reply 4", 0],
    ["Reply 1", 0],
    ["Reply 2", 1],
    ["Reply 3", 2],
  ]);
  expect(parseLemmyComments({ items }, postId, true)).toHaveLength(5);
  expect(parseLemmyComments({ items }, postId)[0]?.authorId).toBe(
    creator.ap_id
  );
  expect(
    parseLemmyComments({ items }, "https://piefed.social/post/99")
  ).toEqual([]);
  const many = Array.from({ length: 100 }, (_, index) =>
    reply(index + 1, `0.${index + 1}`)
  );
  expect(parseLemmyComments({ items: many }, postId)).toHaveLength(50);
  const v3 = {
    ...legacy,
    comment: {
      ...reply(1, "0.1").comment,
      score: undefined,
      published_at: undefined,
      published,
      content: "x".repeat(5000),
    },
  };
  const [first] = parseLemmyComments({ comments: [v3] }, postId);
  expect(first?.authorId).toBe(creator.ap_id);
  expect(first?.score).toBe(82);
  expect(first?.body).toHaveLength(4000);
});
