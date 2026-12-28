import { useRouter } from "expo-router";
import type { Href } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { BlueskyIcon } from "@/features/feed/components/bluesky-icon";
import { BlueskyWarning } from "@/features/feed/components/bluesky-warning";
import { ConcealedMediaCover } from "@/features/feed/components/concealed-media-cover";
import { readExternalParent } from "@/features/feed/lib/external-interactions";
import { getExternalPostView } from "@/features/feed/lib/external-post-view";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import {
  mediaGridImageUrl,
  mediaPosterUrl,
} from "@/features/feed/lib/media-url";
import { UserBadge } from "@/features/home/components/user-badge";
import { nativeNetworkPath } from "@/features/network/lib/network-paths";
import { fetchPostDetail } from "@/features/post/lib/post-api";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { surface3d } from "../lib/message-recipes";
import { MessageImage } from "./messages-primitives";

const cache = new Map<string, Promise<FeedPost>>();
interface PreviewProps {
  postId: string;
  path?: string;
}
export function MessagePostPreview(props: PreviewProps) {
  const { user } = useSessionContext();
  const viewer = user?.id ?? "guest";
  return (
    <PostPreview
      key={JSON.stringify([viewer, props.postId])}
      {...props}
      viewer={viewer}
    />
  );
}
function PostPreview({
  postId,
  path,
  viewer,
}: PreviewProps & { viewer: string }) {
  const router = useRouter();
  const { theme, isDark } = useAppTheme();
  const panel = surface3d(isDark);
  const [post, setPost] = useState<FeedPost | null>(null);
  const [failed, setFailed] = useState(false);
  const apiBase = getApiBaseUrl();
  useEffect(() => {
    let active = true;
    if (postId.startsWith("at://")) {
      const controller = new AbortController();
      void (async () => {
        try {
          const result = await readExternalParent(postId, controller.signal);
          if (!active) {
            return;
          }
          if (result?.id === postId) {
            setPost(getExternalPostView(result));
          } else {
            setFailed(true);
          }
        } catch {
          if (active) {
            setFailed(true);
          }
        }
      })();
      return () => {
        active = false;
        controller.abort();
      };
    }
    const key = `${apiBase}:${viewer}:${postId}`;
    const load = async () => {
      let request = cache.get(key);
      if (!request) {
        request = (async () => {
          const detail = await fetchPostDetail(postId, {
            apiBase,
            cookie: await authClient.getCookie(),
          });
          return detail.post;
        })();
        cache.set(key, request);
        if (cache.size > 32) {
          const oldest = cache.keys().next().value;
          if (oldest) {
            cache.delete(oldest);
          }
        }
      }
      try {
        const result = await request;
        if (active) {
          setPost(result);
          setFailed(false);
        }
      } catch {
        cache.delete(key);
        if (active) {
          setFailed(true);
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [apiBase, postId, viewer]);
  const media = post?.attachments?.[0];
  let preview: string | null = null;
  if (media) {
    if (media.type === "VIDEO" || media.mimeType?.startsWith("video/")) {
      preview = post?.external
        ? (media.thumbnailKey ?? null)
        : mediaPosterUrl(apiBase, media.id, media.thumbnailKey);
    } else {
      preview = mediaGridImageUrl(apiBase, media);
    }
  }
  const destination = path && nativeNetworkPath(path);
  const handleOpen = () =>
    destination
      ? router.push(destination as Href)
      : router.push({ params: { postId }, pathname: "/posts/[postId]" });
  return (
    <BlueskyWarning key={postId} item={post?.external ?? {}}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="View shared post"
        onPress={handleOpen}
        style={{
          backgroundColor: panel.background,
          borderRadius: 14,
          boxShadow: panel.shadows,
          maxWidth: 320,
          width: "100%",
          overflow: "hidden",
        }}
      >
        <View style={{ gap: 8, padding: 12 }}>
          {post?.user ? (
            <View
              style={{ alignItems: "center", flexDirection: "row", gap: 8 }}
            >
              <UserAvatar
                url={post.user.avatarUrl}
                userId={post.external ? undefined : post.user.id}
                size={36}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <View
                  style={{ alignItems: "center", flexDirection: "row", gap: 4 }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: theme.inputText,
                      flexShrink: 1,
                      fontFamily: "SofiaProBold",
                      fontSize: 13,
                    }}
                  >
                    {post.user.displayName ?? post.user.username}
                  </Text>
                  <UserBadge
                    badge={post.user.badge ?? null}
                    badges={post.user.badges ?? []}
                    communityRoles={post.user.communityMemberships ?? []}
                  />
                </View>
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.dividerText,
                    fontFamily: "SofiaProReg",
                    fontSize: 12,
                  }}
                >
                  @{post.user.username}
                </Text>
              </View>
            </View>
          ) : null}
          <Text
            numberOfLines={3}
            style={{
              color: theme.inputText,
              fontFamily: "SofiaProReg",
              fontSize: 14,
            }}
          >
            {post?.moderated
              ? "Restricted post"
              : (post?.content ??
                (failed ? "This post is unavailable" : "Loading post…"))}
          </Text>
        </View>
        {preview && (post?.explicitContent || post?.moderated) ? (
          <View
            style={{
              alignItems: "center",
              height: 160,
              justifyContent: "center",
              overflow: "hidden",
            }}
          >
            {media ? (
              <ConcealedMediaCover apiBase={apiBase} media={media} />
            ) : null}
            <Text style={{ color: theme.inputText, fontFamily: "SofiaProMed" }}>
              {post.moderated ? "Restricted media" : "Sensitive media"}
            </Text>
          </View>
        ) : null}
        {preview && !post?.explicitContent && !post?.moderated ? (
          <MessageImage
            source={preview}
            style={{ height: 160, width: "100%" }}
          />
        ) : null}
        <View
          style={{
            borderTopColor: theme.dividerLine,
            borderTopWidth: 1,
            flexDirection: "row",
            justifyContent: "space-between",
            padding: 10,
          }}
        >
          {postId.startsWith("at://") ? (
            <BlueskyIcon size={16} />
          ) : (
            <Text
              style={{
                color: theme.dividerText,
                fontFamily: "SofiaProReg",
                fontSize: 12,
              }}
            >
              asocialmedia
            </Text>
          )}
          <Text
            style={{
              color: theme.dividerText,
              fontFamily: "SofiaProMed",
              fontSize: 12,
            }}
          >
            View post ↗
          </Text>
        </View>
      </Pressable>
    </BlueskyWarning>
  );
}
