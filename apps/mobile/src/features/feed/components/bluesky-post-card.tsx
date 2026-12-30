import type { ExternalPost } from "@asm/protocols/contracts";
import { useRecyclingState } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import {
  ArrowUpRight,
  Ban,
  EyeOff,
  Flag,
  UserPlus,
  UserRoundMinus,
} from "lucide-react-native";
import { memo, useEffect } from "react";

import { useSessionContext } from "@/features/auth/state/session";
import { PostDetailCard } from "@/features/post/components/post-detail-card";
import { SafetyDialog } from "@/features/settings/components/safety-dialog";
import { openExternalUrl } from "@/lib/interaction/open-url";

import { rememberExternalPost } from "../lib/external-cache";
import { getExternalPostView } from "../lib/external-post-view";
import type { FeedPost } from "../lib/feed-types";
import { useExternalFeedback } from "../state/use-external-feedback";
import { useExternalFollow } from "../state/use-external-follow";
import { BlueskyWarning } from "./bluesky-warning";
import { MoreMenu } from "./more-menu";
import type { MenuAnchor } from "./more-menu";
import { PostCard } from "./post-card";
import { ShareSheet } from "./share-sheet";

export { BlueskyIcon } from "./bluesky-icon";

export const BlueskyPostCard = memo(
  ({
    post,
    detail = false,
    onDiscussion,
    onShare,
  }: {
    post: ExternalPost;
    detail?: boolean;
    onDiscussion?: () => void;
    onShare?: (post: FeedPost) => void;
  }) => {
    const view = getExternalPostView(post);
    const { user } = useSessionContext();
    const router = useRouter();
    useEffect(
      () => rememberExternalPost(post, user?.id ?? "guest"),
      [post, user?.id]
    );
    const [menuPost, setMenuPost] = useRecyclingState(post, [
      post.id,
      user?.id,
    ]);
    const [safety, setSafety] = useRecyclingState<"report" | "block" | null>(
      null,
      [post.id, user?.id]
    );
    const feedback = useExternalFeedback(menuPost);
    const [anchor, setAnchor] = useRecyclingState<MenuAnchor | null>(null, [
      post.id,
    ]);
    const follow = useExternalFollow(menuPost.author.id, Boolean(anchor));
    let followLabel = follow.following ? "Unfollow in ASM" : "Follow in ASM";
    if (follow.pending) {
      followLabel = "Loading follow…";
    }
    if (follow.failed) {
      followLabel = "Retry follow state";
    }
    const discussion = () =>
      onDiscussion
        ? onDiscussion()
        : router.push({ params: { uri: post.id }, pathname: "/external-post" });
    // Web's ExternalShareButton opens the in-app share dialog. Surfaces that
    // already mount a ShareSheet pass onShare so one sheet serves the list;
    // a card without one falls back to its own sheet, mounted only while open.
    const [localShare, setLocalShare] = useRecyclingState<FeedPost | null>(
      null,
      [post.id, user?.id]
    );
    const share = (target: FeedPost) =>
      onShare ? onShare(target) : setLocalShare(target);
    return (
      <BlueskyWarning item={post} contentKey={post.id}>
        <>
          {detail ? (
            <PostDetailCard
              onMore={(target, next) => {
                setMenuPost(target.external ?? post);
                setAnchor(next);
              }}
              onOpenMedia={(index) =>
                router.push({
                  params: { index: String(index), uri: post.id },
                  pathname: "/external-media",
                })
              }
              onShare={share}
              onToggleEddies={discussion}
              post={view}
              viewerId={user?.id}
            />
          ) : (
            <PostCard
              hasThreadChild={false}
              hasThreadParent={false}
              onMore={(target, next) => {
                setMenuPost(target.external ?? post);
                setAnchor(next);
              }}
              onShare={share}
              post={view}
              viewerId={user?.id}
            />
          )}
          {anchor ? (
            <MoreMenu<{
              type: "post" | "author" | "open" | "follow" | "report" | "block";
            }>
              anchor={anchor}
              entries={[
                {
                  action: { type: "follow" },
                  followPost: view,
                  icon: UserPlus,
                  label: followLabel,
                },
                ...(user
                  ? [
                      {
                        action: { type: "report" as const },
                        icon: Flag,
                        label: "Report to Asocialmedia",
                      },
                      {
                        action: { type: "block" as const },
                        icon: Ban,
                        label: "Block author",
                        destructive: true,
                      },
                    ]
                  : []),
                {
                  action: { type: "post" },
                  icon: EyeOff,
                  label: "Not interested",
                },
                {
                  action: { type: "author" },
                  icon: UserRoundMinus,
                  label: "Mute author in asocialmedia",
                },
                {
                  action: { type: "open" },
                  icon: ArrowUpRight,
                  label:
                    menuPost.source === "mastodon"
                      ? "Open original"
                      : "Open on Bluesky",
                },
              ]}
              onAction={({ type }) => {
                if (type === "report" || type === "block") {
                  setSafety(type);
                } else if (type === "follow") {
                  void follow.toggle();
                } else if (type === "open") {
                  void openExternalUrl(menuPost.url);
                } else {
                  void feedback(type);
                }
              }}
              onClose={() => setAnchor(null)}
            />
          ) : null}
          {user && safety ? (
            <SafetyDialog
              block={safety === "block"}
              close={() => setSafety(null)}
              target={{
                kind: "external",
                id: menuPost.id,
                label: menuPost.url,
                authorId: menuPost.author.id,
                account: {
                  username: menuPost.author.handle,
                  displayName: menuPost.author.displayName,
                  avatarUrl: menuPost.author.avatarUrl,
                },
              }}
            />
          ) : null}
          {localShare ? (
            <ShareSheet onClose={() => setLocalShare(null)} post={localShare} />
          ) : null}
        </>
      </BlueskyWarning>
    );
  }
);
BlueskyPostCard.displayName = "BlueskyPostCard";
