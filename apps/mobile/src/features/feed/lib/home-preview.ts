import type { ExternalPost } from "@asm/protocols/contracts";
import {
  blueskyMediaIsExplicit,
  externalPostSchema,
} from "@asm/protocols/discovery";
import { create } from "zustand";

import { isFreshEntry } from "@/lib/cache/persistent-cache";
import type { PersistedEntry } from "@/lib/cache/persistent-cache";
import { readSnapshot, writeSnapshot } from "@/lib/cache/persistent-file";
import { registerViewerCache } from "@/lib/offline/logout";
import { historyLimit } from "@/lib/offline/preferences";

import { safeFeedEntries } from "../state/feed-privacy";
import { continuationAfter, receivedAt } from "./bluesky-feed";
import type { HomeContinuation } from "./bluesky-feed";
import { clearHomePosition, preloadHomePosition } from "./home-position";
import { homeWindowAge, homeWindowStart } from "./home-window";

// The last active source window is distinct from the unordered viewing history.
// Keep request times per post so a late write cannot bypass a block cutoff.
const file = "viewed-home-v1-head";
const limit = 6;
const maxAge = 24 * 60 * 60 * 1000;
type SavedPost = ExternalPost & { continuation?: HomeContinuation };

const validCursor = (cursor: unknown) =>
  cursor === null || (typeof cursor === "string" && cursor.length <= 16_384);
function validContinuation(value: HomeContinuation) {
  const next = value.nextPosition;
  return (
    validCursor(value.cursor) &&
    (next === null ||
      next === undefined ||
      (validCursor(next.cursor) &&
        [0, 1, 2].includes(next.level) &&
        Number.isSafeInteger(next.pages) &&
        next.pages >= 0 &&
        Number.isSafeInteger(next.topicPage) &&
        next.topicPage >= 0))
  );
}

interface Preview {
  scope: string;
  posts: ExternalPost[];
  reading?: ExternalPost[];
}
export const useHomePreview = create<{ head?: Preview }>(() => ({}));
let revision = 0;
let writes = Promise.resolve();
let lastHead: Preview | undefined;

function eligible(post: ExternalPost) {
  return post.source === "bluesky" && !blueskyMediaIsExplicit(post);
}

export async function preloadHomePreview() {
  await Promise.all([preloadHomePosition(), preloadHead()]);
}

async function preloadHead() {
  const start = revision;
  const snapshot = await readSnapshot<SavedPost>(file);
  const entries = await safeFeedEntries(snapshot.entries);
  if (start !== revision) {
    return;
  }
  const posts: ExternalPost[] = [];
  const reading: ExternalPost[] = [];
  let scope: string | undefined;
  const now = Date.now();
  for (const [key, entry] of Object.entries(entries).slice(0, historyLimit())) {
    if (!isFreshEntry(entry, now, maxAge)) {
      continue;
    }
    const parsed = externalPostSchema.safeParse(entry.data);
    if (!parsed.success || !eligible(parsed.data)) {
      continue;
    }
    const [prefix] = key.split("|");
    if (
      !prefix ||
      key !== `${prefix}|${parsed.data.id}` ||
      (scope && scope !== prefix)
    ) {
      continue;
    }
    scope = prefix;
    receivedAt.set(parsed.data, entry.fetchedAt);
    if (posts.length < limit) {
      posts.push(parsed.data);
    }
    if (isFreshEntry(entry, now, homeWindowAge)) {
      if (
        entry.data.continuation &&
        validContinuation(entry.data.continuation)
      ) {
        const { cursor, nextPosition } = entry.data.continuation;
        continuationAfter.set(parsed.data, { cursor, nextPosition });
      }
      reading.push(parsed.data);
    }
  }
  if (scope && posts.length) {
    useHomePreview.setState({ head: { scope, posts, reading } });
    lastHead = undefined;
  }
}

export function previewForScope(head: Preview | undefined, scope: string) {
  return head?.scope === scope ? head.posts : undefined;
}

function replacePreview(entries: Record<string, PersistedEntry<SavedPost>>) {
  revision += 1;
  const start = revision;
  useHomePreview.setState({ head: undefined });
  writes = writes
    .then(() =>
      revision === start
        ? writeSnapshot(file, { entries, version: 1 })
        : undefined
    )
    .catch(() => {
      // A missing preview only costs the next launch a live read.
    });
  return writes;
}

export function rememberHomePreview(
  scope: string,
  posts: readonly ExternalPost[],
  windowAnchor?: string | null
) {
  const head: ExternalPost[] = [];
  const capacity = windowAnchor === undefined ? limit : historyLimit();
  const anchorIndex =
    windowAnchor && posts.length > capacity
      ? posts.findIndex((post) => post.id === windowAnchor)
      : 0;
  const start = homeWindowStart(posts.length, capacity, anchorIndex);
  // Settling on a different card usually keeps the same source window.
  if (
    lastHead?.scope === scope &&
    lastHead.posts.length === Math.min(capacity, posts.length - start) &&
    lastHead.posts.every((post, index) => post === posts[start + index])
  ) {
    return writes;
  }
  for (const post of posts.slice(start, start + capacity * 2)) {
    const fetchedAt = receivedAt.get(post);
    if (!fetchedAt || !eligible(post)) {
      continue;
    }
    head.push(post);
    if (head.length === capacity) {
      break;
    }
  }
  // A new scroll offset usually leaves every payload in the same place.
  if (
    lastHead?.scope === scope &&
    head.length === lastHead.posts.length &&
    head.every((post, index) => post === lastHead?.posts[index])
  ) {
    return writes;
  }
  const entries: Record<string, PersistedEntry<SavedPost>> = {};
  for (const post of head) {
    const fetchedAt = receivedAt.get(post);
    if (!fetchedAt) {
      continue;
    }
    const continuation =
      windowAnchor !== undefined && continuationAfter.get(post);
    entries[`${scope}|${post.id}`] = {
      data: continuation ? { ...post, continuation } : post,
      fetchedAt,
    };
  }
  lastHead = { scope, posts: head };
  return replacePreview(entries);
}

export async function clearHomePreview() {
  lastHead = undefined;
  await Promise.all([clearHomePosition(), replacePreview({})]);
}
registerViewerCache(clearHomePreview);
