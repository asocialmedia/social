import { externalProvider } from "@asm/protocols/discovery";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScrollViewInstance, TextInputInstance } from "react-native";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { useComposerStore } from "@/features/composer/state/composer-store";
import { GuestAuthBar } from "@/features/home/components/guest-auth-bar";
import { invalidateProtocolResources } from "@/features/network/state/use-protocol-resource";
import { PostDetailHeader } from "@/features/post/components/post-detail-header";
import { PostDetailSkeleton } from "@/features/post/components/post-detail-skeleton";
import { usePostEntrance } from "@/features/post/components/use-post-entrance";
import { recordExternalPostVisit } from "@/features/post/lib/post-api";
import {
  externalPostHeader,
  externalUriActor,
} from "@/features/post/lib/post-header";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useConnectivity } from "@/lib/network/connectivity";
import { useAppTheme } from "@/theme";

import { cachedExternalPost, forgetExternalPost } from "../lib/external-cache";
import { readExternalDetail } from "../lib/external-interactions";
import { externalPostView } from "../lib/external-post-view";
import type { FeedPost } from "../lib/feed-types";
import { useBlueskyProfile } from "../state/use-bluesky-profile";
import { useExternalDiscussion } from "../state/use-external-discussion";
import { useExternalFollowRevision } from "../state/use-external-follow";
import { useExternalRevalidation } from "../state/use-external-revalidation";
import { BlueskyPostCard } from "./bluesky-post-card";
import { BlueskyUnavailable } from "./bluesky-unavailable";
import { ExternalDiscussion } from "./external-discussion";
import { ExternalRelatedFeed } from "./external-related-feed";
import { ExternalResponses } from "./external-responses";
import { PostReadNotice } from "./post-read-notice";
import { ShareSheet } from "./share-sheet";

export function ExternalPostScreen() {
  const { uri: param } = useLocalSearchParams<{ uri: string }>();
  const uri = typeof param === "string" ? param : "";
  const { user } = useSessionContext();
  const unavailable = useConnectivity(
    (state) => state.offline && uri.startsWith("https://")
  );
  return (
    <ExternalPostContent
      key={JSON.stringify([user?.id, uri, unavailable])}
      uri={uri}
    />
  );
}

function ExternalPostContent({ uri }: { uri: string }) {
  const { user } = useSessionContext();
  const { theme } = useAppTheme();
  const offline = useConnectivity((state) => state.offline);
  const composerOpen = useComposerStore((state) => state.isOpen);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const retryRelated = useRef<(() => void) | null>(null);
  const loadMoreRelated = useRef<(() => void) | null>(null);
  const [showDiscussion, setShowDiscussion] = useState(true);
  const revision = useExternalFollowRevision((state) =>
    uri.startsWith("https://") ? (state.remote[user?.id ?? "guest"] ?? 0) : 0
  );
  const discussion = useExternalDiscussion(uri, !offline, revision);
  const router = useRouter();
  const entering = usePostEntrance();
  const insets = useSafeAreaInsets();

  const [data, setData] = useState<Awaited<
    ReturnType<typeof readExternalDetail>
  > | null>(() => {
    if (uri.startsWith("https://")) {
      return null;
    }
    const cached = cachedExternalPost(uri, user?.id ?? "guest");
    return cached ? { post: cached } : null;
  });
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const profile = useBlueskyProfile(
    data?.post?.author.id ?? externalUriActor(uri),
    uri.startsWith("at://") || (!offline && Boolean(data?.post))
  );
  const header = externalPostHeader(
    data?.post?.author ?? null,
    uri.startsWith("https://") && !data?.post ? undefined : profile.data,
    uri.startsWith("https://") ? "Mastodon" : "Bluesky"
  );

  const viewer = user?.id ?? "guest";
  const sequence = useRef(0);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      sequence.current += 1;
      const own = sequence.current;
      try {
        const next = await readExternalDetail(uri, signal);
        if (!signal?.aborted && own === sequence.current) {
          if (!next.post) {
            forgetExternalPost(uri, viewer);
            setSharePost(null);
          }
          setData(next);

          setError(false);
        }
      } catch {
        if (!signal?.aborted && own === sequence.current) {
          if (uri.startsWith("https://")) {
            setSharePost(null);
            setData(null);
          }
          setError(true);
        }
      }
    },
    [uri, viewer]
  );

  useEffect(() => {
    const controller = new AbortController();
    if (composerOpen || offline) {
      return () => controller.abort();
    }
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        void load(controller.signal);
      }
    });
    return () => controller.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Session changes refresh viewer-specific engagement state.
  }, [load, composerOpen, user?.id, offline, revision]);

  useExternalRevalidation(
    !offline && !composerOpen && Boolean(data?.post?.source === "mastodon"),
    load
  );
  // Web client-post records one history visit per open for signed-in
  // viewers. The ref keeps refetches (composer close, session refresh) from
  // recording the same open again.
  const loadedPost = data?.post ?? null;
  const visitedUri = useRef<string | null>(null);
  useEffect(() => {
    if (
      !user?.id ||
      !loadedPost ||
      loadedPost.source === "mastodon" ||
      visitedUri.current === loadedPost.id
    ) {
      return;
    }
    visitedUri.current = loadedPost.id;
    void (async () => {
      await recordExternalPostVisit(loadedPost, {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      });
      // Web invalidates ["post-history"] so Recently viewed updates at once.
      invalidateProtocolResources("post-history:");
    })();
  }, [loadedPost, user?.id]);

  const openDiscussion = () => {
    setShowDiscussion((current) => !current);
  };

  const topBar = (
    <PostDetailHeader
      post={data?.post ? externalPostView(data.post) : null}
      bannerUrl={header.bannerUrl}
      title={header.title}
      subtitle={header.subtitle}
      onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
    />
  );
  const behavior = Platform.OS === "ios" ? "padding" : "height";
  const style = { backgroundColor: theme.containerBg, flex: 1 };
  if (!offline && !data && !error && discussion.status === "loading") {
    return (
      <KeyboardAvoidingView behavior={behavior} style={style}>
        {topBar}
        <PostDetailSkeleton />
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView behavior={behavior} style={style}>
      {topBar}
      <Animated.ScrollView
        entering={entering}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        ref={scrollRef}
        contentContainerStyle={{
          paddingBottom: insets.bottom + (user ? 24 : 180),
        }}
        onScroll={({ nativeEvent }) => {
          if (
            nativeEvent.contentOffset.y +
              nativeEvent.layoutMeasurement.height >=
            nativeEvent.contentSize.height - 1200
          ) {
            loadMoreRelated.current?.();
          }
        }}
        scrollEventThrottle={100}
        keyboardShouldPersistTaps="handled"
      >
        {!offline && !data?.post && (error || data) ? (
          <View style={{ margin: 16 }}>
            <BlueskyUnavailable
              source={externalProvider(uri)}
              retrying={retrying}
              message={
                error
                  ? "Couldn’t load the original."
                  : "It may be private or removed."
              }
              onRetry={() => {
                setRetrying(true);
                void load().finally(() => setRetrying(false));
              }}
            />
          </View>
        ) : null}
        {data?.post ? (
          <BlueskyPostCard
            detail
            key={data.post.id}
            onDiscussion={openDiscussion}
            onShare={setSharePost}
            post={data.post}
          />
        ) : null}
        {offline ? (
          <PostReadNotice
            title={data?.post ? "Saved post" : "Post unavailable offline"}
            description={
              data?.post
                ? "Replies and related posts will load when you’re back online."
                : "Reconnect to load this post."
            }
          />
        ) : null}
        {showDiscussion &&
        !offline &&
        (!uri.startsWith("https://") || data?.post) ? (
          <View>
            <ExternalDiscussion
              asm={data?.post?.asm}
              comments={discussion.comments}
              onVoteConfirmed={discussion.handleVoteConfirmed}
              partial={discussion.partial}
              hasMore={discussion.hasMore}
              inputRef={inputRef}
              loadingMore={discussion.loadingMore}
              onChanged={async () => {
                await Promise.all([load(), discussion.reload()]);
              }}
              onLoadMore={() => {
                void discussion.loadMore();
              }}
              onReply={() => inputRef.current?.focus()}
              status={discussion.status}
              onRetry={() => {
                discussion.retry();
                if (error) {
                  void load();
                }
                retryRelated.current?.();
              }}
              uri={uri}
            />
          </View>
        ) : null}
        {!offline && (data?.post || uri.startsWith("at://")) ? (
          <ExternalResponses uri={uri} hideWhenEmpty />
        ) : null}
        {data && !offline && (data.post || uri.startsWith("at://")) ? (
          <ExternalRelatedFeed
            excludeUri={uri}
            retryRef={retryRelated}
            combinedRetry={showDiscussion && discussion.status === "error"}
            loadMoreRef={loadMoreRelated}
            onViewAll={() => router.replace("/")}
          />
        ) : null}
      </Animated.ScrollView>
      {user ? null : (
        <View className="absolute inset-x-0 bottom-0">
          <GuestAuthBar />
        </View>
      )}
      <ShareSheet onClose={() => setSharePost(null)} post={sharePost} />
    </KeyboardAvoidingView>
  );
}
