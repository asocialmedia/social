import type { PersistedClient } from "@tanstack/react-query-persist-client";

import { FEED_WAKE_AGE_MS } from "./feed-wake-refresh";
import { parseApiJson } from "./parse-api-json";

export const FEED_SNAPSHOT_AGE = 7 * 24 * 60 * 60_000;
interface FeedQuery {
  queryKey: readonly unknown[];
  state: { status: string; dataUpdatedAt: number };
}

export function shouldPersistFeed(query: FeedQuery, viewer: string) {
  const [kind, name, owner] = query.queryKey;
  const age = Date.now() - query.state.dataUpdatedAt;
  if (
    query.state.status !== "success" ||
    !(age >= 0 && age < FEED_SNAPSHOT_AGE)
  ) {
    return false;
  }
  if (kind === "network-settings") {
    return name === viewer && viewer !== "guest";
  }
  if (owner !== viewer) {
    return false;
  }
  if (kind === "trending-feed") {
    return true;
  }
  if (kind === "bluesky-discovery") {
    return query.queryKey[5] !== "video" && query.queryKey[7] !== "explore";
  }
  return (
    kind === "post-feed" &&
    ["latest", "for-you", "trending", "following"].includes(String(name))
  );
}

export function serializeFeedSnapshot(saved: PersistedClient) {
  const queries = saved.clientState.queries
    .toSorted(
      (left, right) =>
        Number(right.queryKey[0] === "network-settings") -
          Number(left.queryKey[0] === "network-settings") ||
        right.state.dataUpdatedAt - left.state.dataUpdatedAt
    )
    .slice(0, 12)
    .map((query) => {
      const data = query.state.data as
        | { pages?: unknown[]; pageParams?: unknown[] }
        | undefined;
      if (!data?.pages || !data.pageParams) {
        return query;
      }
      return {
        ...query,
        state: {
          ...query.state,
          data: {
            pages: data.pages.slice(0, 3).map((page) => {
              if (
                !page ||
                typeof page !== "object" ||
                !("items" in page) ||
                !Array.isArray(page.items)
              ) {
                return page;
              }
              // Do not turn a short-lived public snapshot into a week of offline copies.
              const items = page.items.filter(
                (post) => post?.source !== "mastodon"
              );
              return items.length === page.items.length
                ? page
                : { ...page, items, needsHeadRefresh: true };
            }),
            pageParams: data.pageParams.slice(0, 3),
          },
        },
      };
    });
  return JSON.stringify({ ...saved, clientState: { mutations: [], queries } });
}

// Only objects actually hydrated from this viewer's snapshot qualify for replay.
// A fresh result with the same ID still goes through normal exposure filtering.
const restoredPosts = new WeakSet<object>();

export function restoredFeedIds(...groups: (readonly { id: string }[])[]) {
  const ids = new Set<string>();
  for (const group of groups) {
    for (const post of group) {
      if (restoredPosts.has(post)) {
        ids.add(post.id);
      }
    }
  }
  return ids;
}

export function restoreFeedSnapshot(text: string, viewer: string) {
  const saved = parseApiJson(text) as PersistedClient;
  const queries = saved.clientState.queries.filter((query) =>
    shouldPersistFeed(query, viewer)
  );
  for (const query of queries) {
    const data = query.state.data as
      | { pages?: Record<string, unknown>[]; pageParams?: unknown[] }
      | undefined;
    if (!Array.isArray(data?.pages) || !data.pageParams) {
      continue;
    }
    for (const page of data.pages) {
      const posts = page?.items ?? page?.posts;
      if (Array.isArray(posts)) {
        for (const post of posts) {
          if (post && typeof post === "object") {
            restoredPosts.add(post);
          }
        }
      }
    }
    // Keep the previous head visible, but never let an intersection observer replay an expired cursor.
    const [head] = data.pages;
    if (!head) {
      continue;
    }
    // Older clients stripped all three cursor fields, even for APIs that
    // only return one. Their local writes may have renewed dataUpdatedAt.
    const stripped =
      head.cursor === null &&
      head.nextCursor === null &&
      head.nextPosition === null;
    if (
      !stripped &&
      head.needsHeadRefresh !== true &&
      Date.now() - query.state.dataUpdatedAt < FEED_WAKE_AGE_MS
    ) {
      continue;
    }
    data.pages = [
      {
        ...head,
        cursor: null,
        nextCursor: null,
        nextPosition: null,
        needsHeadRefresh: true,
      },
    ];
    data.pageParams = data.pageParams.slice(0, 1);
    query.state.isInvalidated = true;
  }
  return { ...saved, clientState: { mutations: [], queries } };
}
