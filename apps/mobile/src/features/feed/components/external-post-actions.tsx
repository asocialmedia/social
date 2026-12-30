import type { ExternalPost } from "@asm/protocols/contracts";
import { externalReplyTarget } from "@asm/protocols/discovery";
import { useRouter } from "expo-router";
import { CornerDownRight, MessageSquare } from "lucide-react-native";
import { View } from "react-native";

import { useSessionContext } from "@/features/auth/state/session";
import { useComposerStore } from "@/features/composer/state/composer-store";
import { useAppTheme } from "@/theme";

import { externalCommentCount } from "../lib/external-post-view";
import { useExternalFeedback } from "../state/use-external-feedback";
import { useExternalInteractions } from "../state/use-external-interactions";
import { ExternalLikeAction } from "./external-like-action";
import {
  BookmarkAction,
  CountButton,
  PostActionRow,
  ShareButton,
  VoteCluster,
} from "./post-actions";

export function ExternalPostActions({
  post,
  discussionExpanded,
  onDiscussion,
  onShare,
  hideBookmark = false,
}: {
  post: ExternalPost;
  discussionExpanded?: boolean;
  onDiscussion: () => void;
  // Opens the surface's in-app ShareSheet (web's ExternalShareButton).
  onShare: () => void;
  hideBookmark?: boolean;
}) {
  const { theme } = useAppTheme();
  const { user } = useSessionContext();
  const router = useRouter();
  const openComposer = useComposerStore((state) => state.open);
  const interaction = useExternalInteractions(post);
  return (
    <PostActionRow>
      <ExternalVoteAction post={post} />
      <CountButton
        expanded={discussionExpanded}
        count={externalCommentCount(post, interaction.state.comments)}
        icon={<MessageSquare color={theme.dividerText} size={16} />}
        label={
          post.source === "mastodon"
            ? "ASM Eddies and Mastodon replies"
            : "Comments and Bluesky replies"
        }
        onPress={onDiscussion}
      />
      <CountButton
        count={interaction.state.responses ?? 0}
        icon={<CornerDownRight color={theme.dividerText} size={16} />}
        label="Respond to this post"
        onPress={() => {
          if (!user) {
            router.push("/(auth)/login");
            return;
          }
          openComposer("post", externalReplyTarget(post));
        }}
      />
      <View className="flex-row items-center gap-1">
        <ShareButton onPress={onShare} />
        {hideBookmark ? null : <ExternalBookmarkAction post={post} />}
      </View>
    </PostActionRow>
  );
}

export function ExternalBookmarkAction({
  post,
  inactiveColor,
  size,
}: {
  post: ExternalPost;
  inactiveColor?: string;
  size?: number;
}) {
  const interaction = useExternalInteractions(post);
  return (
    <BookmarkAction
      inactiveColor={inactiveColor}
      size={size}
      active={interaction.state.bookmarked}
      disabled={interaction.pending}
      onPress={() => {
        void interaction.mutate({
          action: "bookmark",
          active: !interaction.state.bookmarked,
          uri: post.id,
        });
      }}
    />
  );
}

export function ExternalVoteAction({
  post,
  inactiveColor,
  labelColor,
  size,
}: {
  post: ExternalPost;
  inactiveColor?: string;
  labelColor?: string;
  size?: number;
}) {
  const { user } = useSessionContext();
  const router = useRouter();
  const interaction = useExternalInteractions(post);
  const feedback = useExternalFeedback(post);
  return (
    <VoteCluster
      engagement={
        <ExternalLikeAction
          post={post}
          color={labelColor ?? inactiveColor}
          size={size ? Math.round(size * 0.57) : 16}
        />
      }
      likeCount={post.upstreamCounts.likes ?? null}
      inactiveColor={inactiveColor}
      labelColor={labelColor}
      size={size}
      aura={interaction.state.amplifications}
      authorName={post.author.displayName}
      onRequireLogin={() => router.push("/(auth)/login")}
      postId={post.id}
      userVote={interaction.state.amplified ? 1 : 0}
      viewerId={user?.id ?? null}
      controller={{
        aura: interaction.state.amplifications,
        userVote: interaction.state.amplified ? 1 : 0,
        vote: (value) => {
          if (value === 1) {
            void interaction.mutate({
              action: "amplify",
              active: !interaction.state.amplified,
              uri: post.id,
            });
          } else {
            void feedback("post");
          }
        },
      }}
    />
  );
}
