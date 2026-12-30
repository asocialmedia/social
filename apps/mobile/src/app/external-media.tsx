import { Image } from "expo-image";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import errorImage from "@/assets/images/error.png";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { useSessionContext } from "@/features/auth/state/session";
import { BlueskyWarning } from "@/features/feed/components/bluesky-warning";
import {
  cachedExternalMedia,
  forgetExternalPost,
} from "@/features/feed/lib/external-cache";
import { readExternalDetail } from "@/features/feed/lib/external-interactions";
import { getExternalPostView } from "@/features/feed/lib/external-post-view";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { useExternalRevalidation } from "@/features/feed/state/use-external-revalidation";
import { externalPostTarget } from "@/features/network/lib/external-target";
import { MediaRouteSkeleton } from "@/features/post/components/media-route-skeleton";
import { PostMediaScreen } from "@/features/post/components/post-media-screen";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { useConnectivity } from "@/lib/network/connectivity";
import { useAppTheme } from "@/theme";

export default function ExternalMediaRoute() {
  const { uri: raw, index = "0" } = useLocalSearchParams();
  const target = externalPostTarget(raw, index);
  const { user } = useSessionContext();
  const viewer = user?.id ?? "guest";
  const offline = useConnectivity((state) => state.offline);
  const [attempt, setAttempt] = useState(0);
  if (target?.pathname !== "/external-media") {
    return <Redirect href="/" />;
  }
  const { uri } = target.params;
  return (
    <ExternalMedia
      key={JSON.stringify([
        uri,
        target.params.index,
        viewer,
        attempt,
        uri.startsWith("https://") && offline,
      ])}
      viewer={viewer}
      uri={uri}
      index={Number(target.params.index)}
      offline={offline}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

function ExternalMedia({
  uri,
  viewer,
  index,
  offline,
  onRetry,
}: {
  uri: string;
  viewer: string;
  index: number;
  offline: boolean;
  onRetry: () => void;
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [post, setPost] = useState<FeedPost | undefined>(() =>
    cachedExternalMedia(uri, viewer)
  );
  const [failure, setFailure] = useState<"missing" | "failed">();
  const missing = failure === "missing";
  useEffect(() => {
    if (post || offline || missing) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const { post: source } = await readExternalDetail(
          uri,
          controller.signal
        );
        if (controller.signal.aborted) {
          return;
        }
        if (!source?.media.length) {
          forgetExternalPost(uri, viewer);
          setFailure("missing");
          return;
        }
        setPost(getExternalPostView(source));
      } catch {
        if (!controller.signal.aborted) {
          setFailure("failed");
        }
      }
    })();
    return () => controller.abort();
  }, [uri, viewer, offline, post, missing]);
  const revision = post?.external?.revision;
  const recheck = useCallback(
    async (signal: AbortSignal) => {
      let allowed = false;
      try {
        const { post: current } = await readExternalDetail(uri, signal);
        allowed = Boolean(
          current &&
          current.id === uri &&
          current.revision === revision &&
          current.media.length
        );
      } catch {
        // Loaded media must be removed when its current visibility is unknown.
      }
      if (!signal.aborted && !allowed) {
        forgetExternalPost(uri, viewer);
        setPost(undefined);
        setFailure("missing");
      }
    },
    [uri, viewer, revision]
  );
  useExternalRevalidation(
    !offline && post?.external?.source === "mastodon",
    recheck
  );
  if (post) {
    return (
      <BlueskyWarning key={uri} item={post.external ?? {}}>
        <PostMediaScreen
          initialIndex={
            Number.isInteger(index)
              ? Math.max(
                  0,
                  Math.min(index, (post.attachments?.length ?? 1) - 1)
                )
              : 0
          }
          initialPost={post}
          postId={uri}
        />
      </BlueskyWarning>
    );
  }
  const close = () =>
    router.canGoBack()
      ? router.back()
      : router.replace({ pathname: "/external-post", params: { uri } });
  if (!offline && !failure) {
    return <MediaRouteSkeleton onClose={close} />;
  }
  let title = "Media didn’t load";
  let description = "Check your connection and try again.";
  if (missing) {
    title = "Media unavailable";
    description = "The original post or its media is no longer available.";
  } else if (offline) {
    title = "Media unavailable offline";
    description = "We’ll try again when you’re back online.";
  }
  return (
    <View
      className="flex-1"
      style={{
        backgroundColor: theme.containerBg,
        paddingTop: insets.top + 8,
        paddingBottom: insets.bottom + 48,
      }}
    >
      <View className="px-4">
        <IconButton3D
          icon={ArrowLeft}
          size={40}
          iconSize={20}
          accessibilityLabel="Go back"
          onPress={close}
        />
      </View>
      <View className="flex-1 items-center justify-center gap-3 px-8">
        <Image
          source={errorImage}
          contentFit="contain"
          style={{ width: 112, height: 112 }}
        />
        <Text
          accessibilityRole="header"
          className="text-center text-xl"
          style={{ color: theme.inputText, fontFamily: "SofiaProBold" }}
        >
          {title}
        </Text>
        <Text
          className="mb-2 max-w-xs text-center text-sm"
          style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
        >
          {description}
        </Text>
        {!offline && failure !== "missing" ? (
          <SettingsButton label="Try again" onPress={onRetry} />
        ) : null}
      </View>
    </View>
  );
}

export { RouteErrorBoundary as ErrorBoundary } from "@/components/feedback/route-error-boundary";
