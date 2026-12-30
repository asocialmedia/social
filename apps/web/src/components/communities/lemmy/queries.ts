"use client";

import type {
  LemmyCommentPreview,
  LemmyDirectory,
  LemmyDiscussion,
  LemmyFeed,
  LemmySort,
} from "@asm/protocols/contracts";
import { recordLemmyVisit } from "@asm/ui/lib/community-history";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useNetworkSettings } from "@/hooks/feed/use-network-settings";

export class LemmyReadError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("Could not load Lemmy");
    this.status = status;
    this.name = "LemmyReadError";
  }
}

async function readLemmy<T>(
  signal: AbortSignal,
  params?: Record<string, string>
): Promise<T> {
  const suffix = params ? `?${new URLSearchParams(params)}` : "";
  const response = await fetch(`/api/protocols/lemmy${suffix}`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) {
    throw new LemmyReadError(response.status);
  }
  return response.json();
}

// A preference or viewer change must also retire any locally revealed content.
export function useLemmyScope() {
  const network = useNetworkSettings();
  return {
    viewer: network.viewer,
    allowExplicit: Boolean(
      network.viewer &&
      network.ready &&
      network.settings.preferences.showExplicitContent
    ),
    queryKey: ["lemmy", network.viewer ?? "guest", network.scope],
  };
}

const policy = {
  gcTime: 0,
  retry: false,
  staleTime: 30_000,
};

export function useLemmyDirectory(enabled: boolean) {
  const { allowExplicit, queryKey } = useLemmyScope();
  const query = useQuery({
    ...policy,
    enabled,
    // Browsing away and back can reuse this viewer's directory. Threads,
    // previews and revealed posts still disappear with their last observer.
    gcTime: 300_000,
    queryKey: [...queryKey, "directory"],
    queryFn: ({ signal }) => readLemmy<LemmyDirectory>(signal),
  });
  const communities = query.isError ? [] : (query.data?.communities ?? []);
  return {
    ...query,
    scope: JSON.stringify(queryKey),
    communities: communities.filter((item) => allowExplicit || !item.nsfw),
  };
}

interface FeedPage {
  cursor: string;
  ids: string[];
}

function firstPage(scope: string) {
  const pages: FeedPage[] = [{ cursor: "", ids: [] }];
  return { scope, pages, index: 0 };
}

export function useLemmyFeed(community: string, sort: LemmySort) {
  const { allowExplicit, queryKey, viewer } = useLemmyScope();
  const visitScope = JSON.stringify(queryKey);
  const scope = JSON.stringify([...queryKey, allowExplicit]);
  const key = JSON.stringify([scope, community, sort]);
  const [history, setHistory] = useState(() => firstPage(key));
  const current = history.scope === key ? history : firstPage(key);
  if (current !== history) {
    setHistory(current);
  }
  const { index, pages } = current;
  const cursor = pages[index]?.cursor ?? "";
  // Only the visible page holds content and revalidates on focus. Other pages
  // keep their signed cursor and canonical IDs for backtracking and deduplication.
  const query = useQuery({
    ...policy,
    queryKey: [
      ...queryKey,
      "community",
      allowExplicit,
      community,
      sort,
      cursor,
    ],
    queryFn: ({ signal }) =>
      readLemmy<LemmyFeed>(signal, {
        community,
        sort,
        ...(cursor ? { cursor } : {}),
      }),
  });
  const data = query.isError ? undefined : query.data;
  useEffect(() => {
    if (viewer && data) {
      recordLemmyVisit(viewer, visitScope, data.community);
    }
  }, [viewer, visitScope, data]);
  const previous = pages.slice(0, index);
  const seen = new Set(previous.flatMap((page) => page.ids));
  const posts = (data?.posts ?? []).filter((post) => {
    if (seen.has(post.id) || (!allowExplicit && post.nsfw)) {
      return false;
    }
    seen.add(post.id);
    return true;
  });
  const known = [...pages];
  if (data) {
    known[index] = { cursor, ids: posts.map((post) => post.id) };
    const next = data.nextCursor;
    // A refreshed upstream cursor invalidates the rest of the old chain.
    if (next !== pages[index + 1]?.cursor) {
      known.length = index + 1;
      if (next && !known.some((page) => page.cursor === next)) {
        known.push({ cursor: next, ids: [] });
      }
    }
  }
  return {
    ...query,
    community:
      allowExplicit || !data?.community.nsfw ? data?.community : undefined,
    posts,
    scope,
    page: index + 1,
    lastKnown: known.length,
    goToPage(page: number) {
      if (known[page - 1] && page !== index + 1) {
        setHistory({ scope: key, pages: known, index: page - 1 });
      }
    },
  };
}

export function useLemmyDiscussion(post: string) {
  const { allowExplicit, queryKey, viewer } = useLemmyScope();
  const query = useQuery({
    ...policy,
    queryKey: [...queryKey, "post", post],
    queryFn: ({ signal }) => readLemmy<LemmyDiscussion>(signal, { post }),
  });
  const mature = query.data?.community.nsfw || query.data?.post.nsfw;
  const scope = JSON.stringify(queryKey);
  useEffect(() => {
    if (viewer && query.isSuccess) {
      recordLemmyVisit(viewer, scope, query.data.community, query.data.post);
    }
  }, [viewer, scope, query.data, query.isSuccess]);
  return {
    ...query,
    discussion: allowExplicit || !mature ? query.data : undefined,
    scope,
  };
}

export function useLemmyPreview(ref: string, postId: string, mature: boolean) {
  const { allowExplicit, queryKey } = useLemmyScope();
  const query = useQuery({
    ...policy,
    enabled: !mature || allowExplicit,
    refetchOnWindowFocus: false,
    queryKey: [...queryKey, "preview", allowExplicit, ref],
    queryFn: ({ signal }) =>
      readLemmy<LemmyCommentPreview>(signal, { preview: ref }),
  });
  const result = query.data;
  if (
    query.isError ||
    !result ||
    result.postId !== postId ||
    typeof result.nsfw !== "boolean" ||
    !Array.isArray(result.comments) ||
    (result.nsfw && !(mature && allowExplicit))
  ) {
    return [];
  }
  return result.comments
    .filter(
      (comment) =>
        comment?.depth === 0 &&
        typeof comment.id === "string" &&
        typeof comment.author === "string" &&
        typeof comment.body === "string" &&
        Number.isFinite(comment.score) &&
        comment.body.trim()
    )
    .slice(0, 2);
}
