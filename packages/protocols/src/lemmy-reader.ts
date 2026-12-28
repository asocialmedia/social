import { z } from "zod";

import { postHasExplicitMedia } from "./content-safety";
import type {
  LemmyComment,
  LemmyCommunity,
  LemmyPost,
  LemmySort,
} from "./lemmy";
import { lemmyLink } from "./lemmy";

export const lemmySeeds = ["lemmy.world", "lemmy.zip"] as const;
export const lemmyCurated = [
  "music@lemmy.world",
  "formula1@lemmy.world",
  "fediverse@piefed.social",
  "fedia@fedia.io",
] as const;
export type LemmyQuery =
  | { kind: "directory" }
  | { kind: "curated"; name: (typeof lemmyCurated)[number] }
  | { kind: "community" | "post" | "comments"; id: number }
  | { kind: "posts"; id: number; sort: LemmySort; cursor?: string };

const limits = { directory: 50, posts: 20, comments: 50 };
const legacySort = { active: "Active", new: "New", hot: "Hot", top: "TopAll" };
const localId = z.number().int().positive().max(2_147_483_647);
const pageCursor = z.string().min(1).max(256);

export function lemmyUrl(seed: string, version: 3 | 4, query: LemmyQuery) {
  if (
    !lemmySeeds.some((host) => host === seed) ||
    (version !== 3 && version !== 4)
  ) {
    throw new TypeError("Unknown Lemmy seed or version");
  }
  const legacy = version === 3;
  const list = { type_: legacy ? "All" : "all" };
  const url = (path: string, params: Record<string, string>) =>
    `https://${seed}/api/v${version}/${path}?${new URLSearchParams(params)}`;
  if (query.kind === "directory") {
    // v3 Active orders communities by creation time. Use activity and
    // subscribers on different seeds so their directories complement each other.
    const activity = legacy ? "TopMonth" : "active_monthly";
    const subscribers = legacy ? "TopAll" : "subscribers";
    return url("community/list", {
      ...list,
      sort: seed === lemmySeeds[0] ? activity : subscribers,
      show_nsfw: "true",
      limit: String(limits.directory),
    });
  }
  if (query.kind === "curated") {
    if (seed !== lemmySeeds[0] || !lemmyCurated.includes(query.name)) {
      throw new TypeError("Unknown curated Lemmy community");
    }
    return url("community", { name: query.name });
  }
  const id = String(localId.parse(query.id));
  if (query.kind === "posts") {
    return url("post/list", {
      ...list,
      community_id: id,
      sort: legacy ? legacySort[query.sort] : query.sort,
      show_nsfw: "true",
      limit: String(limits.posts),
      ...(query.cursor === undefined
        ? {}
        : { page_cursor: pageCursor.parse(query.cursor) }),
    });
  }
  if (query.kind === "comments") {
    // max_depth disables the page limit on some Lemmy versions. Bound the
    // number of fetched rows first and enforce depth when building the tree.
    return url("comment/list", {
      ...list,
      post_id: id,
      sort: legacy ? "Hot" : "hot",
      limit: String(limits.comments),
    });
  }
  return url(query.kind === "community" ? "community" : "post", { id });
}

const absentOrFalse = z.literal(false).optional();
const live = {
  id: localId,
  removed: z.literal(false),
  deleted: z.literal(false),
  local_removed: absentOrFalse,
  hidden: absentOrFalse,
  banned: absentOrFalse,
  federation_pending: absentOrFalse,
};
const accessible = {
  blocked: absentOrFalse,
  banned_from_community: absentOrFalse,
  hidden: absentOrFalse,
  community_actions: z
    .object({
      received_ban_at: z.never().optional(),
      blocked_at: z.never().optional(),
    })
    .optional(),
};
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\s@!]+$/u);
const publicUrl = z.string().transform(lemmyLink);
const apId = publicUrl.pipe(z.string());
const actor = {
  name,
  ap_id: apId.optional(),
  actor_id: apId.optional(),
};
const count = z.number().int().nonnegative();
const communityCounts = {
  subscribers: count.optional(),
  posts: count.optional(),
  users_active_month: count.optional(),
};
const community = z.object({
  ...live,
  ...actor,
  ...communityCounts,
  visibility: z.enum(["public", "Public"]),
  nsfw: z.boolean(),
  title: z.string().trim().max(512).optional(),
  description: z.string().optional(),
  sidebar: z.string().optional(),
  summary: z.string().optional(),
  icon: publicUrl.optional(),
  banner: publicUrl.optional(),
});
const communityView = z.object({
  ...accessible,
  community,
  counts: z.object(communityCounts).optional(),
});

const categories: [string, RegExp][] = [
  ["gaming", /gam(?:e|ing)|nintendo|xbox|playstation|steamdeck|minecraft/u],
  [
    "sports",
    /sports?|football|soccer|formula ?1|nfl|nba|baseball|cricket|hockey/u,
  ],
  ["music", /music|guitar|concert|playlist|vinyl/u],
  [
    "education",
    /asklemmy|questions|education|books|history|learn|\btil\b|you ?should ?know|wikipedia/u,
  ],
  ["art", /comic|arts?\b|artshare|design|xkcd|photograph|\bpics\b/u],
  [
    "science-tech",
    /tech|science|linux|programming|programmer|selfhost|open ?source|android|privacy|3dprinting|fediverse|\bai\b/u,
  ],
  [
    "lifestyle",
    /\bcats?\b|\bdogs?\b|\baww\b|gardening|food|cooking|nature|cars|health|hobbies/u,
  ],
  [
    "entertainment",
    /memes?|humor|funny|shitpost|jokes|television|movies|anime|trek|fauxmoi|tenforward|greentext|videos/u,
  ],
];

function communityCard({
  community: item,
  counts,
}: z.infer<typeof communityView>): LemmyCommunity | null {
  const id = item.ap_id ?? item.actor_id;
  if (!id) {
    return null;
  }
  const title = item.title || item.name;
  const subject = `${item.name} ${title}`.replaceAll("_", " ").toLowerCase();
  const nsfw =
    item.nsfw ||
    postHasExplicitMedia({ content: subject, semanticTags: [item.name] });
  return {
    id,
    ref: String(item.id),
    handle: `!${item.name}@${new URL(id).hostname}`,
    title,
    description: (item.sidebar ?? item.description ?? item.summary ?? "").slice(
      0,
      12_000
    ),
    icon: item.icon ?? null,
    banner: item.banner ?? null,
    category: nsfw
      ? "adult"
      : (categories.find(([, pattern]) => pattern.test(subject))?.[0] ??
        "society"),
    activeMonthly: item.users_active_month ?? counts?.users_active_month ?? 0,
    subscribers: item.subscribers ?? counts?.subscribers ?? 0,
    posts: item.posts ?? counts?.posts ?? 0,
    nsfw,
  };
}

const envelope = z.record(z.string(), z.unknown());
function rows(
  raw: unknown,
  key: "communities" | "posts" | "comments",
  limit: number
) {
  const data = envelope.parse(raw);
  // v4 standardizes all paged responses on items/next_page.
  const items = data.items ?? data[key];
  if (!Array.isArray(items)) {
    throw new TypeError("Missing Lemmy listing");
  }
  return { items: items.slice(0, limit) as unknown[], next: data.next_page };
}

function uniqueCards<T extends { id: string }>(
  items: unknown[],
  card: (item: unknown) => T | null
) {
  const byId = new Map<string, T>();
  for (const item of items) {
    const result = card(item);
    if (result && !byId.has(result.id)) {
      byId.set(result.id, result);
    }
  }
  return [...byId.values()];
}

function readCommunity(raw: unknown) {
  const parsed = communityView.safeParse(raw);
  return parsed.success ? communityCard(parsed.data) : null;
}

export function parseLemmyDirectory(raw: unknown) {
  return uniqueCards(
    rows(raw, "communities", limits.directory).items,
    readCommunity
  );
}

export function parseLemmyCommunity(raw: unknown) {
  const { community_view } = z
    .object({ community_view: z.nonoptional(z.unknown()) })
    .parse(raw);
  return readCommunity(community_view);
}

const creatorView = {
  ...accessible,
  community,
  creator: z.object({
    ...actor,
    id: localId,
    deleted: z.literal(false),
    banned: absentOrFalse,
    removed: absentOrFalse,
  }),
  creator_banned: absentOrFalse,
  creator_banned_from_community: z.literal(false),
  creator_blocked: absentOrFalse,
  person_actions: z.object({ blocked_at: z.never().optional() }).optional(),
};
function author(
  view: {
    creator: z.infer<typeof creatorView.creator>;
    creator_banned?: boolean;
  },
  creatorId: number
) {
  const id = view.creator.ap_id ?? view.creator.actor_id;
  // v3 reports site bans on Person. v4 moves the flag into each view.
  if (
    !id ||
    view.creator.id !== creatorId ||
    (view.creator.banned !== false && view.creator_banned !== false)
  ) {
    return null;
  }
  return {
    author: `@${view.creator.name}@${new URL(id).hostname}`,
    authorId: id,
  };
}

const creation = {
  ...live,
  creator_id: localId,
  ap_id: apId,
  published: z.iso.datetime({ offset: true }).optional(),
  published_at: z.iso.datetime({ offset: true }).optional(),
  score: z.number().int().optional(),
};
const post = z.object({
  ...creation,
  community_id: localId,
  nsfw: z.boolean(),
  name: z.string().trim().min(1).max(1024),
  comments: count.optional(),
  body: z.string().optional(),
  url: publicUrl.optional(),
  thumbnail_url: publicUrl.optional(),
  embed_title: z.string().optional(),
  embed_description: z.string().optional(),
  alt_text: z.string().optional(),
  url_content_type: z.string().optional(),
});
const postView = z.object({
  ...creatorView,
  post,
  counts: z.object({ comments: count, score: z.number().int() }).optional(),
});

// Direct attachments never double as an unguarded outbound preview link.
// A video or audio post can still carry a thumbnail for the image proxy.
function preview(item: z.infer<typeof post>) {
  const url = item.url ?? null;
  const path = url ? new URL(url).pathname : "";
  const mime = item.url_content_type?.trim().toLowerCase() ?? "";
  const image =
    mime.startsWith("image/") ||
    /\.(?:avif|gif|heic|jpe?g|jxl|png|svg|webp)$/iu.test(path);
  const media =
    image ||
    /^(?:audio|video)\//u.test(mime) ||
    /\.(?:aac|avi|flac|m3u8|m4[av]|mkv|mov|mp[34]|ogg|opus|wav|webm)$/iu.test(
      path
    );
  const thumbnail = item.thumbnail_url ?? (image ? url : null);
  const linked =
    url && !media && url !== item.ap_id && url !== item.thumbnail_url;
  return {
    url: linked ? url : null,
    image: thumbnail === item.ap_id ? null : thumbnail,
    linkTitle: linked ? (item.embed_title?.slice(0, 512) ?? null) : null,
    linkDescription: linked
      ? (item.embed_description?.slice(0, 1024) ?? null)
      : null,
  };
}

function readPost(
  raw: unknown,
  parent: LemmyCommunity | string
): LemmyPost | null {
  const parsed = postView.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const view = parsed.data;
  const item = view.post;
  const published = item.published_at ?? item.published;
  const byline = author(view, item.creator_id);
  const group = communityCard({ community: view.community });
  if (
    !published ||
    !byline ||
    !group ||
    item.community_id !== view.community.id ||
    (typeof parent === "string"
      ? group.id !== parent
      : group.id !== parent.id ||
        group.ref !== parent.ref ||
        group.nsfw !== parent.nsfw)
  ) {
    return null;
  }
  return {
    id: item.ap_id,
    ref: String(item.id),
    title: item.name,
    published,
    ...byline,
    body: (item.body ?? "").slice(0, 16_000),
    ...preview(item),
    score: item.score ?? view.counts?.score ?? 0,
    comments: item.comments ?? view.counts?.comments ?? 0,
    nsfw:
      group.nsfw ||
      item.nsfw ||
      postHasExplicitMedia({
        content: [
          item.name,
          item.body,
          item.embed_title,
          item.embed_description,
          item.alt_text,
          item.url,
        ].join(" "),
      }),
  };
}

export function parseLemmyPosts(raw: unknown, communityId: string) {
  const { items, next } = rows(raw, "posts", limits.posts);
  return {
    posts: uniqueCards(items, (item) => readPost(item, communityId)),
    nextCursor: pageCursor.safeParse(next).data ?? null,
  };
}

export function parseLemmyPost(raw: unknown) {
  const { post_view, community_view } = z
    .object({
      post_view: z.nonoptional(z.unknown()),
      community_view: z.nonoptional(z.unknown()),
    })
    .parse(raw);
  const group = readCommunity(community_view);
  const item = group && readPost(post_view, group);
  return item && group ? { post: item, community: group } : null;
}

const commentView = z.object({
  ...creatorView,
  post,
  counts: z.object({ score: z.number().int() }).optional(),
  comment: z.object({
    ...creation,
    content: z.string().trim().min(1),
    post_id: localId,
    path: z.string().regex(/^0(?:\.[1-9]\d{0,9}){1,6}$/u),
    nsfw: z.boolean().optional(),
  }),
});

export function parseLemmyComments(
  raw: unknown,
  postId: string,
  allowExplicit = false
): LemmyComment[] {
  const branches = new Map<string, { path: string; card: LemmyComment }[]>();
  const seen = new Set<string>();
  const paths = new Set<string>();
  for (const row of rows(raw, "comments", limits.comments).items) {
    const parsed = commentView.safeParse(row);
    if (!parsed.success) {
      continue;
    }
    const view = parsed.data;
    const item = view.comment;
    const byline = author(view, item.creator_id);
    const published = item.published_at ?? item.published;
    const group = communityCard({ community: view.community });
    if (
      !published ||
      !byline ||
      !group ||
      view.post.ap_id !== postId ||
      item.post_id !== view.post.id ||
      view.post.community_id !== view.community.id ||
      !item.path.endsWith(`.${item.id}`) ||
      seen.has(item.ap_id) ||
      paths.has(item.path) ||
      (!allowExplicit &&
        (group.nsfw ||
          view.post.nsfw ||
          item.nsfw ||
          postHasExplicitMedia({ content: item.content })))
    ) {
      continue;
    }
    seen.add(item.ap_id);
    paths.add(item.path);
    const parent = item.path.slice(0, item.path.lastIndexOf("."));
    const children = branches.get(parent) ?? [];
    children.push({
      path: item.path,
      card: {
        id: item.ap_id,
        ...byline,
        body: item.content.slice(0, 4000),
        score: item.score ?? view.counts?.score ?? 0,
        depth: 0,
        published,
      },
    });
    branches.set(parent, children);
  }
  // Rows can arrive before their parent. Only emit connected branches so a
  // filtered or missing ancestor never reassigns a reply to another author.
  const thread: LemmyComment[] = [];
  function visit(path: string, depth: number) {
    for (const child of branches.get(path) ?? []) {
      thread.push({ ...child.card, depth });
      visit(child.path, depth + 1);
    }
  }
  visit("0", 0);
  return thread;
}
