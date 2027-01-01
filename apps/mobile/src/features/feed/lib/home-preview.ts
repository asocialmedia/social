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

import { safeFeedEntries } from "../state/feed-privacy";
import { receivedAt } from "./bluesky-feed";
import { clearHomePosition, preloadHomePosition } from "./home-position";

// One small, ordered window alongside the much larger offline viewing history.
// Keep request times per post so a late write cannot bypass a block cutoff.
const file = "viewed-home-v1-head";
const limit = 6;
const maxAge = 24 * 60 * 60 * 1000;
interface Preview {
  scope: string;
  posts: ExternalPost[];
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
  const snapshot = await readSnapshot<ExternalPost>(file);
  const entries = await safeFeedEntries(snapshot.entries);
  if (start !== revision) {
    return;
  }
  const posts: ExternalPost[] = [];
  let scope: string | undefined;
  const now = Date.now();
  for (const [key, entry] of Object.entries(entries).slice(0, limit)) {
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
    posts.push(parsed.data);
  }
  if (scope && posts.length) {
    useHomePreview.setState({ head: { scope, posts } });
  }
}

export function previewForScope(head: Preview | undefined, scope: string) {
  return head?.scope === scope ? head.posts : undefined;
}

function replacePreview(entries: Record<string, PersistedEntry<ExternalPost>>) {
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
  posts: readonly ExternalPost[]
) {
  const entries: Record<string, PersistedEntry<ExternalPost>> = {};
  const head: ExternalPost[] = [];
  for (const post of posts.slice(0, limit * 2)) {
    const fetchedAt = receivedAt.get(post);
    if (!fetchedAt || !eligible(post)) {
      continue;
    }
    entries[`${scope}|${post.id}`] = { data: post, fetchedAt };
    head.push(post);
    if (head.length === limit) {
      break;
    }
  }
  // Appending a page does not normally change the head.
  if (
    lastHead?.scope === scope &&
    head.length === lastHead.posts.length &&
    head.every((post, index) => post === lastHead?.posts[index])
  ) {
    return writes;
  }
  lastHead = { scope, posts: head };
  return replacePreview(entries);
}

export async function clearHomePreview() {
  lastHead = undefined;
  await Promise.all([clearHomePosition(), replacePreview({})]);
}
registerViewerCache(clearHomePreview);
