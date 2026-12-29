import {
  and,
  communityVisibilityWhere,
  externalPostStates,
  externalBlockIds,
  hiddenExternalTargets,
  refreshExternalPost,
  fromPrismaDateTime,
  getPostDataQuery,
  mapPostData,
  prisma,
  readNetworkPreferences,
  filterExternalMediaSafety,
} from "@asm/db";
import type { PostData, PostsPage } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalPostSchema,
  externalUriSchema,
  mastodonActorForPost,
  mastodonInstance,
  defaultNetworkPreferences,
} from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";
import { networkPostAllowed } from "@/lib/posts/network-content-policy";
import { externalPostView } from "@/lib/posts/presentation";
import type { PresentedPost } from "@/lib/posts/presentation";
import { postsForReader } from "@/lib/posts/reader-content-policy";
import { hydrateViewerPosts } from "@/lib/posts/thread-reply-restrictions";
import { consumeProtocolBudget } from "@/lib/protocols/budget";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import { readBlueskyPosts } from "@/lib/protocols/service";

async function recoverMastodonPosts(
  uris: string[],
  userId: string,
  signal: AbortSignal
) {
  const saved = new Map<string, ExternalPost>();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
  const origins = Map.groupBy(uris, (uri) =>
    mastodonInstance.parse(new URL(uri).hostname)
  );
  await Promise.allSettled(
    [...origins].map(async ([instance, refs]) => {
      const requested = new Set(refs);
      const ids = [...new Set(refs.map((uri) => uri.split("/").at(-1) ?? ""))];
      // Bound each server independently. Rotate large collections so older
      // references also get a chance to resolve on a later visit.
      const windows = Math.ceil(ids.length / 80);
      const first = (Math.floor(Date.now() / 30_000) % windows) * 80;
      for (
        let offset = first;
        offset < Math.min(first + 80, ids.length);
        offset += 20
      ) {
        deadline.throwIfAborted();
        // oxlint-disable-next-line no-await-in-loop -- stop scheduling reads at the first budget rejection
        await consumeProtocolBudget(userId, "read", true);
        // oxlint-disable-next-line no-await-in-loop -- one read per origin at a time
        const result = await readMastodonResource(
          {
            kind: "batch",
            instance,
            ids: ids.slice(offset, offset + 20).join(","),
          },
          deadline
        );
        for (const item of result.items) {
          if (requested.has(item.id)) {
            saved.set(item.id, item);
          }
        }
      }
    })
  );
  return saved;
}

async function recoverSavedPosts(
  uris: string[],
  userId: string,
  signal: AbortSignal
) {
  const recovered = new Map<string, ExternalPost>();
  if (!uris.length) {
    return recovered;
  }
  // Rotate a bounded batch so permanent omissions cannot starve later saves.
  const start =
    (Math.floor(Date.now() / 30_000) % Math.ceil(uris.length / 25)) * 25;
  const batch = uris.slice(start, start + 25);
  try {
    await consumeProtocolBudget(userId, "read", true);
    const posts = await readBlueskyPosts(
      batch,
      AbortSignal.any([signal, AbortSignal.timeout(2000)]),
      crypto.randomUUID()
    );
    for (const post of posts) {
      if (
        batch.includes(post.id) &&
        post.id.startsWith(`at://${post.author.id}/app.bsky.feed.post/`)
      ) {
        recovered.set(post.id, post);
      }
    }
    // Never clear a snapshot based on an incomplete batch or a pending safety verdict.
    await Promise.allSettled(
      [...recovered].map(([uri, post]) => refreshExternalPost(uri, post))
    );
  } catch {
    signal.throwIfAborted();
  }
  return recovered;
}

export async function savedLibrary(
  request: Request,
  kind: "amplified" | "bookmarks"
) {
  const amplified = kind === "amplified";
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Mirrors the profile tabs: "posts" (default) returns regular posts (and external fleets), while
  // "gusts" returns only short-form video posts.
  const url = new URL(request.url);
  const isGustFilter = !amplified && url.searchParams.get("filter") === "gusts";

  const [bookmarks, externalEngagements] = await Promise.all([
    amplified
      ? prisma.orm.public.Votes.select("postId", "createdAt")
          .where((vote) => and(vote.userId.eq(user.id), vote.value.eq(1)))
          .orderBy((vote) => vote.createdAt.desc())
          .all()
      : prisma.orm.public.Bookmarks.select("postId", "createdAt")
          .where({ userId: user.id })
          .orderBy((bookmark) => bookmark.createdAt.desc())
          .all(),
    isGustFilter
      ? Promise.resolve([])
      : prisma.orm.public.ExternalEngagements.where((entry) =>
          and(
            entry.userId.eq(user.id),
            amplified ? entry.amplified.eq(true) : entry.bookmarked.eq(true)
          )
        )
          .select("externalPostId", "updatedAt", "amplifiedAt")
          .include("externalPost", (post) =>
            post.select("uri", "snapshot", "available", "checkedAt")
          )
          .orderBy((entry) =>
            amplified ? entry.amplifiedAt.desc() : entry.updatedAt.desc()
          )
          .all(),
  ]);

  const postIds = bookmarks
    .map((bookmark) => bookmark.postId)
    .filter((postId): postId is string => Boolean(postId));

  const postRows =
    postIds.length > 0
      ? await getPostDataQuery(prisma.orm, user.id)
          .where((post) =>
            and(
              post.id.in(postIds),
              communityVisibilityWhere(user.id)(post),
              post.moderated.eq(false),
              ...(amplified ? [] : [post.isGust.eq(isGustFilter)])
            )
          )
          .all()
      : [];
  const posts = await hydrateViewerPosts(postRows.map(mapPostData), user.id);

  const postById = new Map(posts.map((post) => [post.id, post]));

  if (isGustFilter) {
    const orderedGusts = postIds
      .map((postId) => postById.get(postId))
      .filter((post): post is PostData => post !== undefined);
    const hydrated = orderedGusts;
    const data: PostsPage = {
      nextCursor: null,
      posts: postsForReader(hydrated, await explicitContentEnabled(user.id)),
    };
    return Response.json(data);
  }

  // Merge by action time so a later visit never moves an amplification.
  const asmItems: { post: PostData; timestamp: number }[] = [];
  for (const b of bookmarks) {
    const post = postById.get(b.postId);
    if (post) {
      asmItems.push({
        post,
        timestamp: b.createdAt ? fromPrismaDateTime(b.createdAt).getTime() : 0,
      });
    }
  }

  let unavailableMastodon = 0;
  let unavailableBluesky = 0;
  const bskyItems: { post: PresentedPost; timestamp: number }[] = [];
  if (externalEngagements.length > 0) {
    const externalUris = externalEngagements
      .map((entry) => entry.externalPost?.uri)
      .filter((uri): uri is string => Boolean(uri));
    const [blocked, hidden] = await Promise.all([
      externalBlockIds(user.id),
      hiddenExternalTargets(externalUris),
    ]);
    const saved = new Map<string, ExternalPost>();
    const missing: string[] = [];
    const federated: string[] = [];
    for (const { externalPost: entry } of externalEngagements) {
      const actor = entry && mastodonActorForPost(entry.uri);
      if (
        entry &&
        actor &&
        url.searchParams.get("federated") === "1" &&
        !blocked.has(actor) &&
        !hidden.has(entry.uri)
      ) {
        federated.push(entry.uri);
        continue;
      }
      if (
        !entry ||
        hidden.has(entry.uri) ||
        blocked.has(entry.uri.split("/")[2]) ||
        !externalUriSchema.safeParse(entry.uri).success
      ) {
        continue;
      }
      const parsed = externalPostSchema.safeParse(entry.snapshot);
      if (
        entry.available &&
        parsed.success &&
        parsed.data.id === entry.uri &&
        parsed.data.author.id === entry.uri.split("/")[2]
      ) {
        saved.set(entry.uri, parsed.data);
      } else {
        missing.push(entry.uri);
      }
    }
    const [recovered, verified] = await Promise.all([
      recoverSavedPosts(missing, user.id, request.signal),
      recoverMastodonPosts(federated, user.id, request.signal),
    ]);
    for (const [uri, post] of verified) {
      saved.set(uri, post);
    }
    unavailableMastodon = federated.filter((uri) => !saved.has(uri)).length;
    unavailableBluesky = missing.filter((uri) => !recovered.has(uri)).length;
    const visibleUris = [...saved.keys(), ...recovered.keys()];
    const statePages = await Promise.all(
      Array.from({ length: Math.ceil(visibleUris.length / 50) }, (_, index) =>
        externalPostStates(
          visibleUris.slice(index * 50, (index + 1) * 50),
          user.id
        )
      )
    );
    const states = new Map(statePages.flatMap((page) => [...page]));
    for (const entry of externalEngagements) {
      const uri = entry.externalPost?.uri;
      if (!uri) {
        continue;
      }
      const raw = saved.get(uri) ?? recovered.get(uri);
      if (!raw) {
        continue;
      }
      const timestamp = amplified ? entry.amplifiedAt : entry.updatedAt;
      bskyItems.push({
        post: externalPostView({ ...raw, asm: states.get(uri) }),
        timestamp: fromPrismaDateTime(timestamp).getTime(),
      });
    }
  }

  const allItems = [...asmItems, ...bskyItems].toSorted(
    (a, b) => b.timestamp - a.timestamp
  );
  const orderedPosts: PresentedPost[] = allItems.map((item) => item.post);

  const settings = await readNetworkPreferences(user.id);
  const preferences = settings?.preferences ?? defaultNetworkPreferences();
  const external = orderedPosts.flatMap((post) =>
    post.external ? [post.external] : []
  );
  const safe = new Set(
    (preferences.showExplicitContent
      ? external
      : await filterExternalMediaSafety(external)
    ).map((post) => post.id)
  );
  const hydrated = orderedPosts.filter(
    (post) =>
      networkPostAllowed(post, preferences) &&
      (!post.external || safe.has(post.external.id))
  );
  const data = {
    ...(unavailableMastodon ? { unavailableMastodon } : {}),
    ...(unavailableBluesky ? { unavailableBluesky } : {}),
    nextCursor: null,
    posts: hydrated,
  };
  return Response.json(data);
}
