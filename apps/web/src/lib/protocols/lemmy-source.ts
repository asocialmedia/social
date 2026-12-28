import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { BoundedCache } from "@asm/protocols/cache";
import { defineSourceAdapter } from "@asm/protocols/contracts";
import type {
  LemmyCommunity,
  LemmyPost,
  LemmyComment,
  LemmySort,
  SourceAdapter,
  SourceReadContext,
} from "@asm/protocols/contracts";
import {
  lemmySeeds,
  lemmyCurated,
  parseLemmyCommunity,
  parseLemmyDirectory,
  parseLemmyPosts,
  parseLemmyPost,
  parseLemmyComments,
  matchesAvoidedTopic,
  readJsonBounded,
} from "@asm/protocols/discovery";
import type { LemmyQuery } from "@asm/protocols/discovery";
import { z } from "zod";

interface Group {
  kind: "community";
  community: LemmyCommunity;
}
interface Story {
  kind: "post";
  community: LemmyCommunity;
  post: LemmyPost;
}
type Item = Group | Story | { kind: "reply"; comment: LemmyComment };
type Listing =
  | { community: string; sort: LemmySort; cursor?: string }
  | undefined;
type Reader = (
  seed: string,
  query: LemmyQuery,
  signal: AbortSignal
) => Promise<unknown>;
interface Policy {
  showExplicitContent: boolean;
  avoidedTopics: readonly string[];
  hidden: (ids: string[], mature?: Set<string>) => Promise<Set<string>>;
  withdraw: (identity: string) => Promise<void>;
}

const reference = z.object({
  seed: z.enum(lemmySeeds),
  kind: z.enum(["post", "community"]),
  local: z.number().int().positive(),
  identity: z.string(),
});
export const lemmyDigest = (input: string) =>
  createHash("sha256").update(input).digest("base64url");

// Local numbers are transport hints. Bind each one to the original AP identity,
// object type and seed, and check that identity again on every resolution.
function seal(value: unknown, secret: string) {
  const body = Buffer.from(JSON.stringify(value));
  const signature = createHmac("sha256", secret)
    .update("asm:lemmy:v1:")
    .update(body)
    .digest();
  return Buffer.concat([signature, body]).toString("base64url");
}

function unseal(value: string, secret: string): unknown {
  if (value.length > 2048 || !/^[\w-]+$/u.test(value)) {
    return null;
  }
  const bytes = Buffer.from(value, "base64url");
  const body = bytes.subarray(32);
  if (
    bytes.length <= 32 ||
    bytes.toString("base64url") !== value ||
    !timingSafeEqual(
      bytes.subarray(0, 32),
      createHmac("sha256", secret).update("asm:lemmy:v1:").update(body).digest()
    )
  ) {
    return null;
  }
  return JSON.parse(body.toString()) as unknown;
}

export function validLemmyMedia(params: URLSearchParams) {
  const secret = process.env.PROTOCOLS_INTERNAL_TOKEN;
  if (
    !secret ||
    process.env.ASM_LEMMY_READS === "0" ||
    params.size !== 3 ||
    !/^[\w-]{43}$/u.test(params.get("revision") ?? "")
  ) {
    return false;
  }
  const target = reference.safeParse(
    unseal(params.get("ref") ?? "", secret)
  ).data;
  const slot = params.get("slot");
  return target?.kind === "post"
    ? slot === "image"
    : target?.kind === "community" && (slot === "icon" || slot === "banner");
}

function bind<T extends LemmyCommunity | LemmyPost>(
  card: T,
  seed: string,
  secret: string
): T {
  const kind = "handle" in card ? "community" : "post";
  return {
    ...card,
    ref: seal(
      { kind, seed, local: Number(card.ref), identity: lemmyDigest(card.id) },
      secret
    ),
  };
}

// Reuse a just-validated public listing for its lazy images. No viewer grants
// enter this cache. On eviction the proxy resolves the signed target afresh.
const recent = new BoundedCache({ maxEntries: 256, maxBytes: 3 * 1024 * 1024 });

function asset(item: Item, index: number) {
  if (item.kind === "reply") {
    return null;
  }
  const card = item.kind === "post" ? item.post : item.community;
  const url =
    item.kind === "post"
      ? item.post.image
      : [item.community.icon, item.community.banner][index];
  if (!url || (item.kind === "post" && index !== 0)) {
    return null;
  }
  const slot =
    item.kind === "post" ? "image" : (["icon", "banner"][index] ?? "icon");
  const text =
    "body" in card
      ? `${card.title}\n${card.body}`
      : `${card.title}\n${card.description}`;
  return {
    url,
    slot,
    text,
    ref: card.ref,
    revision: lemmyDigest(JSON.stringify([url, text])),
  };
}

function mediaProxy(item: Item, index: number) {
  const media = asset(item, index);
  if (!media) {
    return null;
  }
  const { ref, slot, revision } = media;
  return `/api/media/lemmy?${new URLSearchParams({ ref, slot, revision })}`;
}

function present(item: Item) {
  if (item.kind === "reply") {
    return item;
  }
  const group: Group = { kind: "community", community: item.community };
  const community = {
    ...item.community,
    icon: mediaProxy(group, 0),
    banner: mediaProxy(group, 1),
  };
  if (item.kind === "post") {
    return {
      ...item,
      community,
      post: { ...item.post, image: mediaProxy(item, 0) },
    };
  }
  return { ...item, community };
}

export function createLemmySource(
  policy: Policy,
  secret: string,
  read: Reader
) {
  const allowed = (item: Group | Story) => {
    const { community } = item;
    if (
      (!policy.showExplicitContent && community.nsfw) ||
      matchesAvoidedTopic(
        community.title,
        [community.category, community.handle],
        policy.avoidedTopics
      )
    ) {
      return false;
    }
    return (
      item.kind === "community" ||
      ((policy.showExplicitContent || !item.post.nsfw) &&
        !matchesAvoidedTopic(
          `${item.post.title} ${item.post.body}`,
          [],
          policy.avoidedTopics
        ))
    );
  };
  async function visible<T extends Story | Group>(
    items: T[],
    remember = true
  ): Promise<T[]> {
    const mature = new Set<string>();
    for (const item of items) {
      if (item.community.nsfw) {
        mature.add(item.community.id);
      }
      if (item.kind === "post" && item.post.nsfw) {
        mature.add(item.post.id);
      }
    }
    const candidates = items.filter(allowed);
    const hidden = await policy.hidden(
      candidates.flatMap((item) =>
        item.kind === "post"
          ? [item.community.id, item.post.id, item.post.authorId ?? ""]
          : [item.community.id]
      ),
      mature
    );
    return candidates.filter((item) => {
      if (
        hidden.has(item.community.id) ||
        (item.kind === "post" &&
          (hidden.has(item.post.id) || hidden.has(item.post.authorId ?? "")))
      ) {
        return false;
      }
      const ref =
        item.kind === "community" ? item.community.ref : item.post.ref;
      if (remember) {
        recent.set(ref, JSON.stringify(item), 30_000);
      }
      return true;
    });
  }
  async function directory(signal: AbortSignal) {
    const sources = [
      ...lemmySeeds.map(async (seed) => {
        const raw = await read(seed, { kind: "directory" }, signal);
        return parseLemmyDirectory(raw).map((entry) =>
          bind(entry, seed, secret)
        );
      }),
      ...lemmyCurated.map(async (name) => {
        const [seed] = lemmySeeds;
        const raw = await read(seed, { kind: "curated", name }, signal);
        const entry = raw === null ? null : parseLemmyCommunity(raw);
        return entry ? [bind(entry, seed, secret)] : [];
      }),
    ];
    const results = await Promise.allSettled(sources);
    if (results.every((result) => result.status === "rejected")) {
      throw new Error("No Lemmy directory available");
    }
    const groups = new Map<string, LemmyCommunity>();
    for (const result of results) {
      if (result.status === "fulfilled") {
        for (const entry of result.value) {
          const previous = groups.get(entry.id);
          if (!previous || (entry.nsfw && !previous.nsfw)) {
            groups.set(entry.id, entry);
          }
        }
      }
    }
    const items = [...groups.values()]
      .toSorted((a, b) => b.activeMonthly - a.activeMonthly)
      .map((community): Group => ({ kind: "community", community }));
    return {
      items: await visible(items),
      cursor: null,
      partial: results.some((result) => result.status === "rejected"),
    };
  }

  async function lookup(ref: string, { signal }: SourceReadContext) {
    const target = reference.safeParse(unseal(ref, secret)).data;
    if (!target) {
      return null;
    }
    const { kind, seed, local } = target;
    const raw = await read(seed, { kind, id: local }, signal);
    if (raw === null) {
      await policy.withdraw(target.identity);
      recent.deleteMatching?.((key) => key === ref);
      return null;
    }
    const result =
      kind === "community" ? parseLemmyCommunity(raw) : parseLemmyPost(raw);
    const item =
      result &&
      ("post" in result
        ? {
            kind: "post" as const,
            post: bind(result.post, seed, secret),
            community: bind(result.community, seed, secret),
          }
        : {
            kind: "community" as const,
            community: bind(result, seed, secret),
          });
    if (
      !item ||
      (item.kind === "post" ? item.post.ref : item.community.ref) !== ref
    ) {
      await policy.withdraw(target.identity);
      recent.deleteMatching?.((key) => key === ref);
      return null;
    }
    const selected = await visible([item]);
    return selected.length ? { ...item, seed, local } : null;
  }

  async function discover(query: Listing, context: SourceReadContext) {
    if (!query) {
      return directory(context.signal);
    }
    const target = await lookup(query.community, context);
    if (target?.kind !== "community") {
      return { items: [], cursor: null, community: null };
    }
    const { community, seed, local } = target;
    const { sort } = query;
    const cursorKey = lemmyDigest(JSON.stringify([community.ref, sort]));
    const cursor = query.cursor
      ? z
          .object({ key: z.literal(cursorKey), value: z.string().max(256) })
          .safeParse(unseal(query.cursor, secret)).data?.value
      : undefined;
    if (query.cursor && !cursor) {
      return { items: [], cursor: null, community: null };
    }
    const raw = await read(
      seed,
      { kind: "posts", id: local, sort, cursor },
      context.signal
    );
    const { posts, nextCursor } = parseLemmyPosts(raw, community.id);
    const items = posts.map((post): Story => ({
      kind: "post",
      community,
      post: bind(post, seed, secret),
    }));
    return {
      items: await visible(items),
      community,
      cursor:
        nextCursor && nextCursor !== cursor
          ? seal({ key: cursorKey, value: nextCursor }, secret)
          : null,
    };
  }

  async function thread(ref: string, context: SourceReadContext) {
    const target = await lookup(ref, context);
    if (target?.kind !== "post") {
      return { post: null, replies: [] };
    }
    const { seed, local, post, community } = target;
    const root: Story = { kind: "post", post, community };
    try {
      const raw = await read(
        seed,
        { kind: "comments", id: local },
        context.signal
      );
      const comments = parseLemmyComments(
        raw,
        post.id,
        policy.showExplicitContent
      );
      const hidden = await policy.hidden(
        comments.flatMap((comment) => [comment.id, comment.authorId ?? ""])
      );
      let excludedDepth = Infinity;
      const replies = comments
        .filter((comment) => {
          if (comment.depth > excludedDepth) {
            return false;
          }
          const exclude =
            hidden.has(comment.id) ||
            hidden.has(comment.authorId ?? "") ||
            matchesAvoidedTopic(comment.body, [], policy.avoidedTopics);
          excludedDepth = exclude ? comment.depth : Infinity;
          return !exclude;
        })
        .map((comment) => ({
          kind: "reply" as const,
          comment,
        }));
      return { post: root, replies, partial: replies.length < post.comments };
    } catch {
      return { post: root, replies: [], partial: true };
    }
  }
  const source = defineSourceAdapter({
    source: "lemmy",
    discover,
    lookup,
    card: present,
    thread,
    mediaProxy,
  } satisfies Omit<SourceAdapter<Item, Listing>, "capabilities">);
  return {
    ...source,
    async resolveMedia(params: URLSearchParams, context: SourceReadContext) {
      const ref = params.get("ref") ?? "";
      if (!reference.safeParse(unseal(ref, secret)).success) {
        return null;
      }
      const cached = recent.get(ref);
      const item = cached
        ? (JSON.parse(cached) as Group | Story)
        : await lookup(ref, context);
      const checked = cached && item ? await visible([item], false) : [item];
      if (!item || !checked.length) {
        return null;
      }
      const selected = asset(item, params.get("slot") === "banner" ? 1 : 0);
      return selected &&
        selected.slot === params.get("slot") &&
        selected.revision === params.get("revision")
        ? selected
        : null;
    },
  };
}

export function lemmySource(policy: Policy) {
  const service = process.env.PROTOCOLS_SERVICE_URL;
  const token = process.env.PROTOCOLS_INTERNAL_TOKEN;
  if (!service || !token || process.env.ASM_LEMMY_READS === "0") {
    throw new Error("Lemmy reads unavailable");
  }
  return createLemmySource(policy, token, async (seed, query, signal) => {
    const url = new URL("/v1/lemmy", service);
    url.searchParams.set("seed", seed);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      headers: { authorization: `Bearer ${token}` },
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Lemmy read unavailable");
    }
    const payload = await readJsonBounded(
      response,
      2 * 1024 * 1024 + 128,
      signal
    );
    return z.object({ result: z.nonoptional(z.unknown()) }).parse(payload)
      .result;
  });
}
