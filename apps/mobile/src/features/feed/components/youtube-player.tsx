import { applicationId } from "expo-application";
import { useContext, useEffect, useMemo } from "react";
import { StyleSheet } from "react-native";
import { WebView } from "react-native-webview";

import { useScreenForeground } from "@/lib/lifecycle/use-screen-foreground";

import {
  isFeedMediaActive,
  subscribeFeedMediaActivity,
  subscribePostVisibility,
} from "../lib/visible-posts";
import { youtubePlayerSource } from "../lib/youtube-player";
import { FeedMediaScope } from "./post-media";

let closeCurrent: (() => void) | undefined;

export default function YouTubePlayer({
  videoId,
  postId,
  onClose,
  onError,
}: {
  videoId: string;
  postId?: string;
  onClose: () => void;
  onError: () => void;
}) {
  const foreground = useScreenForeground();
  const feed = useContext(FeedMediaScope);
  const source = useMemo(
    () => youtubePlayerSource(videoId, applicationId),
    [videoId]
  );
  useEffect(() => {
    if (!foreground || (feed && !isFeedMediaActive(feed))) {
      onClose();
      return;
    }
    closeCurrent?.();
    closeCurrent = onClose;
    const stopFeed = feed
      ? subscribeFeedMediaActivity(feed, () => {
          if (!isFeedMediaActive(feed)) {
            onClose();
          }
        })
      : undefined;
    const stopPost =
      feed && postId
        ? subscribePostVisibility(postId, (visible) => {
            if (!visible) {
              onClose();
            }
          })
        : undefined;
    return () => {
      stopFeed?.();
      stopPost?.();
      if (closeCurrent === onClose) {
        closeCurrent = undefined;
      }
    };
  }, [foreground, feed, postId, onClose]);

  if (!source || !foreground) {
    return null;
  }
  return (
    <WebView
      source={source}
      style={styles.player}
      allowsInlineMediaPlayback
      allowsFullscreenVideo
      mediaPlaybackRequiresUserAction={false}
      scrollEnabled={false}
      startInLoadingState
      originWhitelist={["*"]}
      onShouldStartLoadWithRequest={({ url }) =>
        url === source.uri || url === "about:blank"
      }
      onError={onError}
      onRenderProcessGone={onError}
      onContentProcessDidTerminate={onError}
    />
  );
}

const styles = StyleSheet.create({
  player: { backgroundColor: "#000000", flex: 1 },
});
