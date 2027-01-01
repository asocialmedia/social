import {
  outlets,
  homeStorySort,
  worldHomeParams,
  needsHomeStories,
  homeSlots,
  articleLinks,
  worldFeedPost,
} from "@asm/ui/lib/world-stories";
import type { WorldEntry } from "@asm/ui/lib/world-stories";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import {
  ArrowUpRight,
  Copy,
  EyeOff,
  Globe,
  CornerDownRight,
  Info,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Text, Pressable } from "react-native";

import { toast } from "@/components/feedback/toast";
import {
  bookmarkChanged,
  onBookmarkChange,
} from "@/features/bookmarks/lib/bookmark-changes";
import { useComposerStore } from "@/features/composer/state/composer-store";
import { DiscussionView } from "@/features/feed/components/external-discussion";
import { FeedDivider } from "@/features/feed/components/feed-divider";
import { MoreMenu } from "@/features/feed/components/more-menu";
import type { MenuAnchor } from "@/features/feed/components/more-menu";
import {
  CountButton,
  BookmarkAction,
} from "@/features/feed/components/post-actions";
import { PostCard } from "@/features/feed/components/post-card";
import { ArticleShareSheet } from "@/features/feed/components/share-sheet";
import {
  amplificationFeedback,
  bookmarkFeedback,
} from "@/features/feed/lib/engagement-feedback";
import { embedImageUrl } from "@/features/feed/lib/link-embeds";
import type { TimelineRow } from "@/features/feed/lib/mixed-feed-rows";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { useOutletPrefs } from "./outlet-prefs";
import { feedCache, useWorldPages, worldOptions } from "./use-world-pages";
import {
  savedKey,
  worldAction,
  fetchEddies,
  setWorldBookmark,
} from "./world-api";
import { logoFiles } from "./world-card";
import { worldPreview } from "./world-preview";

export function useWorldHome(
  rows: TimelineRow[],
  viewer: string,
  scope: string,
  profile: string,
  locale: string,
  enabled: boolean,
  variant: string,
  rankedStartId?: string
) {
  const prefs = useOutletPrefs();
  const { data, more, failed, cacheKey, fresh, accept, reload } = useWorldPages(
    new URLSearchParams(
      worldHomeParams(profile, homeStorySort(variant), prefs)
    ).toString(),
    viewer,
    scope,
    locale,
    enabled && prefs.ready
  );
  const stories = data?.stories;
  const bluesky =
    variant === "latest"
      ? 0
      : rows.filter((row) => row.kind === "bluesky").length;
  useEffect(() => {
    if (
      !failed &&
      stories &&
      needsHomeStories(rows.length, stories.length, bluesky)
    ) {
      void more();
    }
  }, [more, rows.length, stories, failed, bluesky]);
  const { slots, tail } = useMemo(
    () =>
      homeSlots(
        rows,
        stories ?? [],
        (row) => row.id,
        (row) =>
          row.kind === "asm"
            ? articleLinks(row.value.post.content)
            : [
                ...articleLinks(row.value.text),
                row.value.externalLink?.url ?? "",
              ],
        (row) => row.kind !== "asm" || !row.value.hasThreadChild,
        variant === "latest" ? (row) => row.createdAt : undefined,
        (row) => row.kind,
        rankedStartId
      ),
    [rows, stories, variant, rankedStartId]
  );
  return {
    slots,
    tail,
    cacheKey,
    fresh,
    accept,
    reload,
    more,
    failed,
    hasMore: enabled && Boolean(data?.nextCursor),
  };
}

function WorldDiscussion({
  story,
  patch,
}: {
  story: WorldEntry;
  patch: (change: Partial<WorldEntry>) => void;
}) {
  const { key } = story;
  const [page, setPage] = useState<Awaited<ReturnType<typeof fetchEddies>>>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  const load = useCallback(
    async (offset = 0) => {
      generation.current += 1;
      const serial = generation.current;
      if (offset) {
        setLoading(true);
      }
      try {
        const next = await fetchEddies(await worldOptions(), key, offset);
        if (serial === generation.current) {
          setFailed(false);
          setPage((current) => ({
            ...next,
            items: [
              ...new Map(
                [...(offset ? (current?.items ?? []) : []), ...next.items].map(
                  (item) => [item.id, item]
                )
              ).values(),
            ],
          }));
        }
      } catch {
        if (serial === generation.current) {
          setFailed(true);
        }
      }
      if (serial === generation.current) {
        setLoading(false);
      }
    },
    [key]
  );
  useEffect(() => {
    void Promise.resolve().then(() => load());
    return () => {
      generation.current += 1;
    };
  }, [load]);
  async function mutate(
    input:
      | { action: "eddie"; requestId: string; content: string }
      | { action: "delete"; id: string }
  ) {
    setPending(true);
    try {
      const result = await worldAction(await worldOptions(), key, input, story);
      patch({ eddies: result?.eddies ?? Math.max(0, (story.eddies ?? 0) - 1) });
      setPending(false);
      return true;
    } catch {
      toast({ title: "Couldn’t update discussion", variant: "destructive" });
      setPending(false);
      return false;
    }
  }
  let status: "error" | "loading" | "ready" = page ? "ready" : "loading";
  if (failed && !page) {
    status = "error";
  }
  return (
    <DiscussionView
      uri={`world:${key}`}
      comments={page?.items ?? []}
      hasMore={Boolean(page?.more)}
      loadingMore={loading}
      status={status}
      partial={failed}
      onChanged={() => load()}
      onLoadMore={() => {
        void load(page?.items.length);
      }}
      onRetry={() => {
        void Promise.resolve().then(() => load());
      }}
      pending={pending}
      maxLength={1000}
      create={(content, requestId) =>
        mutate({ action: "eddie", content, requestId })
      }
      remove={(id) => mutate({ action: "delete", id })}
    />
  );
}

export function HomeStory({
  story,
  viewer,
  cacheKey,
}: {
  story: WorldEntry;
  viewer: string;
  cacheKey: string;
}) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const { title, url, key, source, saved } = story;
  const bookmarkId = `world:${savedKey(story)}`;
  const api = getApiBaseUrl();
  const name = outlets[source];
  const caption = `${title} — ${name}`;
  const { image, wideImage } = worldPreview(story);
  const thumbnail = image ? embedImageUrl(api, image) : undefined;
  const muted = { color: theme.dividerText, fontFamily: "SofiaProReg" };
  const patch = useCallback(
    (change: Partial<WorldEntry>) => {
      const current = feedCache.read(cacheKey).data;
      if (current) {
        feedCache.setData(cacheKey, {
          ...current,
          stories: current.stories.map((entry) =>
            entry.key === key ? { ...entry, ...change } : entry
          ),
        });
      }
    },
    [cacheKey, key]
  );
  useEffect(
    () =>
      onBookmarkChange((event) => {
        if (event.viewer === viewer && event.postId === bookmarkId) {
          patch({ saved: event.saved });
        }
      }),
    [bookmarkId, viewer, patch]
  );
  async function run(work: () => Promise<void>) {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await work();
    } catch {
      toast({
        title: "Couldn’t update story",
        description: "Please try again.",
        variant: "destructive",
      });
    }
    setBusy(false);
  }
  function vote(value: number) {
    setAnchor(null);
    void run(async () => {
      const result = await worldAction(
        await worldOptions(),
        key,
        {
          action: "vote",
          value: story.vote === value ? 0 : value,
        },
        story
      );
      if (result) {
        patch({ vote: result.vote, amplifications: result.amplifications });
        if (value === 1) {
          toast(amplificationFeedback(result.vote === 1, "this story"));
        }
      }
    });
  }
  function bookmark() {
    void run(async () => {
      if (!(await setWorldBookmark(story, !saved, await worldOptions()))) {
        throw new Error("Bookmark failed");
      }
      bookmarkChanged(viewer, bookmarkId, !saved);
      toast(bookmarkFeedback(!saved));
    });
  }
  if (story.vote === -1) {
    return (
      <Pressable className="p-4" onPress={() => vote(0)}>
        <Text style={muted}>Story muted · Undo</Text>
      </Pressable>
    );
  }
  const data = worldFeedPost(
    { ...story, image },
    `${api}/world/${logoFiles[source] ?? `${source}.png`}`
  );
  const post = { ...data, embeds: JSON.stringify(data.embeds) };
  const openAuthor = () =>
    router.push({ pathname: "/world", params: { source } });
  const openArticle = () => {
    void openExternalUrl(url);
  };
  const share = () => setSharing(true);
  async function copyLink() {
    try {
      if (await Clipboard.setStringAsync(url)) {
        toast({ title: "Link copied" });
        return;
      }
    } catch {
      // Native clipboard access may be unavailable.
    }
    toast({ title: "Couldn’t copy link", variant: "destructive" });
  }
  return (
    <>
      <PostCard
        post={post}
        viewerId={viewer}
        hasThreadParent={false}
        hasThreadChild={false}
        onMore={(_, position) => setAnchor(position)}
        onShare={share}
        onOpenDetail={openArticle}
        world={{
          wideImage,
          openAuthor,
          discussion: <WorldDiscussion story={story} patch={patch} />,
          vote: { aura: data.aura, userVote: story.vote ?? 0, vote },
          respond: (
            <CountButton
              count={0}
              icon={<CornerDownRight color={theme.dividerText} size={16} />}
              label="Respond to this post"
              onPress={() =>
                useComposerStore
                  .getState()
                  .openWithContext({ kind: "world", story })
              }
            />
          ),
          bookmark: (
            <BookmarkAction
              active={Boolean(saved)}
              disabled={busy}
              onPress={bookmark}
            />
          ),
        }}
      />
      <FeedDivider color={theme.cardBorder} />
      {sharing && (
        <ArticleShareSheet
          article={{ url, caption, thumbnail }}
          onClose={() => setSharing(false)}
        />
      )}
      <MoreMenu<{ type: "open" | "source" | "mute" | "info" | "copy" }>
        anchor={anchor}
        entries={[
          {
            action: { type: "open" },
            icon: ArrowUpRight,
            label: "Read article",
          },
          {
            action: { type: "source" },
            icon: Globe,
            label: `More from ${name}`,
          },
          { action: { type: "copy" }, icon: Copy, label: "Copy link" },
          ...(story.matched?.length
            ? [
                {
                  action: { type: "info" as const },
                  icon: Info,
                  label: "Why this story?",
                },
              ]
            : []),
          { action: { type: "mute" }, icon: EyeOff, label: "Mute story" },
        ]}
        onAction={({ type }) => {
          if (type === "open") {
            openArticle();
          } else if (type === "source") {
            openAuthor();
          } else if (type === "copy") {
            void copyLink();
          } else if (type === "info") {
            toast({
              title: "Matches your interests",
              description: story.matched?.join(", "),
            });
          } else {
            vote(-1);
          }
        }}
        onClose={() => setAnchor(null)}
      />
    </>
  );
}
