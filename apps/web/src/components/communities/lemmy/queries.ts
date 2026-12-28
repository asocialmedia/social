"use client";

import type {
  LemmyDirectory,
  LemmyDiscussion,
  LemmyFeed,
  LemmySort,
} from "@asm/protocols/contracts";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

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
function useLemmyScope() {
  const network = useNetworkSettings();
  return {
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
    queryKey: [...queryKey, "directory"],
    queryFn: ({ signal }) => readLemmy<LemmyDirectory>(signal),
  });
  const communities = query.isError ? [] : (query.data?.communities ?? []);
  return {
    ...query,
    communities: communities.filter((item) => allowExplicit || !item.nsfw),
  };
}

// Keep focus revalidation bounded even if the reader stays on this feed.
const maxFeedPages = 5;

export function useLemmyFeed(community: string, sort: LemmySort) {
  const { allowExplicit, queryKey } = useLemmyScope();
  const query = useInfiniteQuery({
    ...policy,
    queryKey: [...queryKey, "community", community, sort],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      readLemmy<LemmyFeed>(signal, {
        community,
        sort,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    getNextPageParam: (page, pages, _cursor, cursors) =>
      pages.length < maxFeedPages &&
      page.nextCursor &&
      !cursors.includes(page.nextCursor)
        ? page.nextCursor
        : null,
  });
  const pages = query.data?.pages ?? [];
  const latest = pages.at(-1);
  const posts = new Map<string, LemmyFeed["posts"][number]>();
  for (const page of pages) {
    for (const post of page.posts) {
      if (allowExplicit || !post.nsfw) {
        posts.set(post.id, post);
      }
    }
  }
  return {
    ...query,
    community:
      allowExplicit || !latest?.community.nsfw ? latest?.community : undefined,
    truncated: pages.length >= maxFeedPages && Boolean(latest?.nextCursor),
    posts: [...posts.values()],
    scope: JSON.stringify(queryKey),
  };
}

export function useLemmyDiscussion(post: string) {
  const { allowExplicit, queryKey } = useLemmyScope();
  const query = useQuery({
    ...policy,
    queryKey: [...queryKey, "post", post],
    queryFn: ({ signal }) => readLemmy<LemmyDiscussion>(signal, { post }),
  });
  const mature = query.data?.community.nsfw || query.data?.post.nsfw;
  return {
    ...query,
    discussion: allowExplicit || !mature ? query.data : undefined,
    scope: JSON.stringify(queryKey),
  };
}
