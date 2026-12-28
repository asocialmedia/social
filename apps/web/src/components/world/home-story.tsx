"use client";

import type { ExternalComment } from "@asm/protocols/discovery";
import {
  outlets,
  homeStorySort,
  worldHomeParams,
  needsHomeStories,
  readWorldPage,
  WorldOrderChangedError,
  uniqueArticles,
  worldRevision,
  worldImageUrl,
} from "@asm/ui/lib/world-stories";
import type { WorldEntry } from "@asm/ui/lib/world-stories";
import { DropdownMenuItem } from "@asm/ui/shadui/dropdown-menu";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Info, Globe, ExternalLink, Copy, VolumeX } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useEffect } from "react";

import { useSession } from "@/app/(main)/session-provider";
import PostCard from "@/components/home/feedview/post-card";
import ShareButton from "@/components/home/feedview/share-button";
import { postMenuItemClass } from "@/components/posts/actions/post-more-button";
import { embedImageProxyUrl } from "@/components/posts/embeds/embed-utils";
import { DiscussionView } from "@/components/protocols/external-discussion";
import { toast } from "@/lib/gooey-toast";
import kyInstance from "@/lib/ky";
import { observeFeedRow } from "@/lib/media/feed-lookahead";
import { worldPostView } from "@/lib/posts/presentation";
import { useComposerStore } from "@/store/composer-store";

import { useSaveStory, useWorldBookmarkKeys } from "./bookmarks";
import { useOutletPrefs } from "./outlet-prefs";
import { useWorldUpdates } from "./use-world-updates";
import { logos } from "./world-card";

export function useHomeStories(
  enabled: boolean,
  viewer: string,
  scope: string,
  profile: string,
  count: number,
  variant = "personalized",
  bluesky = 0
) {
  const sort = homeStorySort(variant);
  const prefs = useOutletPrefs();
  const params = worldHomeParams(profile, sort, prefs);
  const queryKey = ["world-home", viewer, scope, profile, sort, prefs];
  const updates = useWorldUpdates(
    enabled,
    viewer,
    queryKey,
    new URLSearchParams(params).toString()
  );
  const query = useInfiniteQuery({
    queryKey,
    enabled,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      readWorldPage(
        (cursor) =>
          kyInstance.get("/api/world/page", {
            signal,
            retry: 0,
            throwHttpErrors: false,
            searchParams: {
              ...params,
              ...(cursor ? { cursor } : {}),
            },
          }),
        pageParam
      ),
    getNextPageParam: (page, _pages, _last, used) =>
      page.nextCursor && !used.includes(page.nextCursor)
        ? page.nextCursor
        : undefined,
    staleTime: 300_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const stories = useMemo(
    () =>
      enabled
        ? uniqueArticles(
            query.data?.pages.flatMap((page) => page.stories) ?? []
          )
        : [],
    [enabled, query.data]
  );
  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  useEffect(() => {
    if (
      enabled &&
      hasNextPage &&
      !isFetching &&
      !isError &&
      needsHomeStories(count, stories.length, bluesky)
    ) {
      void fetchNextPage();
    }
  }, [
    enabled,
    count,
    bluesky,
    stories.length,
    hasNextPage,
    isFetching,
    isError,
    fetchNextPage,
  ]);
  return {
    stories,
    ...updates,
    hasMore: enabled && hasNextPage,
    more:
      query.error instanceof WorldOrderChangedError
        ? query.refetch
        : fetchNextPage,
    loadingMore: isFetching,
    failed: isError,
  };
}

function WorldDiscussion({
  endpoint,
  queryKey,
  id,
  pending,
  mutate,
}: {
  endpoint: string;
  queryKey: string[];
  id: string;
  pending: boolean;
  mutate: (
    input:
      | { action: "eddie"; requestId: string; content: string }
      | { action: "delete"; id: string }
  ) => Promise<boolean>;
}) {
  const discussion = useInfiniteQuery({
    queryKey,
    retry: false,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      kyInstance
        .get(`${endpoint}&offset=${pageParam}`, { signal })
        .json<{ items: ExternalComment[]; more: boolean }>(),
    getNextPageParam: (page, pages) =>
      page.more ? pages.length * 30 : undefined,
  });
  return (
    <DiscussionView
      post={{ id }}
      comments={discussion}
      maxLength={1000}
      pending={pending}
      submit={(content, requestId) =>
        mutate({ action: "eddie", content, requestId })
      }
      remove={(commentId) => mutate({ action: "delete", id: commentId })}
    />
  );
}
export function HomeStory({ story }: { story: WorldEntry }) {
  const { user } = useSession();
  const client = useQueryClient();

  const [state, setState] = useState(story);
  const [hnSaved, setHnSaved] = useState<boolean>();
  if (state.key !== story.key) {
    setState(story);
    setHnSaved(undefined);
  }

  const { key, url, source, summary, title } = story;
  const name = outlets[source];
  const endpoint = `/api/world/actions?key=${key}${worldRevision(story)}`;
  const queryKey = ["world-eddies", user?.id ?? "guest", key];
  const action = useMutation({
    mutationFn: async (
      json:
        | { action: "vote"; value: number }
        | { action: "eddie"; requestId: string; content: string }
        | { action: "delete"; id: string }
    ) => {
      const response = await kyInstance.post(endpoint, { json, retry: 0 });
      return response.status === 204 ? null : response.json<WorldEntry>();
    },
    onSuccess: (result) => {
      setState(
        result ?? { ...state, eddies: Math.max(0, (state.eddies ?? 0) - 1) }
      );
      void client.invalidateQueries({
        queryKey: ["world-home"],
        refetchType: "none",
      });
      void client.invalidateQueries({
        queryKey: ["world-feed"],
        refetchType: "none",
      });
    },
    onError: () =>
      toast({ title: "Couldn’t update story", variant: "destructive" }),
  });
  const vote = (value: number) =>
    action.mutate({ action: "vote", value: value === state.vote ? 0 : value });
  const aura = { aura: state.amplifications ?? 0, userVote: state.vote ?? 0 };
  const keys = useWorldBookmarkKeys();
  const saved = {
    isBookmarkedByUser: story.hnId
      ? (hnSaved ?? Boolean(story.saved))
      : (keys.data?.includes(key) ?? Boolean(story.saved)),
  };
  const bookmark = useSaveStory(story, saved.isBookmarkedByUser);
  const image = worldImageUrl(key);
  const thumbnail = embedImageProxyUrl(image);
  if (state.vote === -1) {
    return (
      <div className="text-muted-foreground flex justify-between border-b p-4 text-sm">
        Story muted
        <button
          type="button"
          disabled={action.isPending}
          onClick={() => vote(0)}
        >
          Undo
        </button>
      </div>
    );
  }
  const authorHref = `/world?source=${source}`;
  const post = worldPostView(
    { ...state, viewCount: story.viewCount, image },
    `/world/${logos[source]}`
  );
  return (
    <div
      className="border-border/60 border-b [contain-intrinsic-block-size:auto_400px] [content-visibility:auto]"
      ref={observeFeedRow}
    >
      <PostCard
        isJoined
        post={{
          ...post,
          world: {
            href: url,
            hasViews: story.viewCount !== undefined,
            authorHref,
            menuItems: (
              <>
                <DropdownMenuItem className={postMenuItemClass} asChild>
                  <Link href={authorHref}>
                    <Globe className="size-4" /> More from {name}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem className={postMenuItemClass} asChild>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="size-4" /> Read article
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className={postMenuItemClass}
                  onSelect={async () => {
                    try {
                      await navigator.clipboard.writeText(url);
                      toast({ title: "Link copied" });
                    } catch {
                      toast({
                        title: "Couldn’t copy link",
                        variant: "destructive",
                      });
                    }
                  }}
                >
                  <Copy className="size-4" /> Copy link
                </DropdownMenuItem>
                {story.matched?.length ? (
                  <DropdownMenuItem
                    className={postMenuItemClass}
                    onSelect={() =>
                      toast({
                        title: "Matches your interests",
                        description: story.matched?.join(", "),
                      })
                    }
                  >
                    <Info className="size-4" /> Why this story?
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  className={postMenuItemClass}
                  disabled={action.isPending}
                  onSelect={() => vote(-1)}
                >
                  <VolumeX className="size-4" /> Mute story
                </DropdownMenuItem>
              </>
            ),
            discussion: (
              <WorldDiscussion
                endpoint={endpoint}
                id={post.id}
                queryKey={queryKey}
                pending={action.isPending}
                mutate={async (input) => {
                  try {
                    await action.mutateAsync(input);
                    return true;
                  } catch {
                    return false;
                  }
                }}
              />
            ),
            vote: { state: aura, vote, pending: action.isPending },
            bookmark: {
              state: saved,
              toggle: () =>
                bookmark.mutate(undefined, {
                  onSuccess: () => {
                    if (story.hnId) {
                      setHnSaved(!saved.isBookmarkedByUser);
                    }
                  },
                }),
              pending: bookmark.isPending,
            },
            respond: () => useComposerStore.getState().shareStory(story),
            share: (
              <ShareButton
                externalPost
                shareUrl={url}
                title={`${title} — ${name}`}
                description={summary}
                thumbnail={thumbnail}
              />
            ),
          },
        }}
      />
    </div>
  );
}
