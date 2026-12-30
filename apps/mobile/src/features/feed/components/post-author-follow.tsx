import { canFollowPostAuthor } from "@asm/protocols/discovery";
import { UserPlus, UserRoundMinus } from "lucide-react-native";

import { useSessionContext } from "@/features/auth/state/session";
import { blueskyConnectionSchema } from "@/features/network/lib/bluesky-connection";
import { networkRequest } from "@/features/network/lib/network-api";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { SettingsButton } from "@/features/settings/components/settings-ui";

import type { FeedPost } from "../lib/feed-types";
import { useAuthorFollow } from "../state/use-author-follow";
import { useExternalFollow } from "../state/use-external-follow";
import { PostMenuRow } from "./post-menu-row";

export function PostAuthorFollow({
  post,
  menu = false,
  onSelected,
}: {
  post: FeedPost;
  menu?: boolean;
  onSelected?: () => void;
}) {
  const { user } = useSessionContext();

  const native = useAuthorFollow(post, user?.id);
  const external = useExternalFollow(
    post.external?.author.id ?? "",
    Boolean(post.external)
  );
  const connection = useProtocolResource(
    `bluesky-connection:${user?.id ?? "guest"}`,
    async (signal) =>
      blueskyConnectionSchema.parse(
        await networkRequest("/api/protocols/bluesky/likes", { signal })
      ),
    Boolean(user && post.external)
  );
  if (
    !canFollowPostAuthor({
      authorId: post.user?.id,
      connectionKnown: Boolean(connection.data),
      externalDid: post.external?.author.id,
      viewerDid: connection.data?.did,
      viewerId: user?.id,
    })
  ) {
    return null;
  }

  const state = post.external ? external : native;
  const { following } = state;
  const label = following ? "Unfollow" : "Follow";
  const toggle = () => {
    void state.toggle();
    onSelected?.();
  };
  if (!menu) {
    return (
      <SettingsButton
        label={following ? "Following" : "Follow"}
        size="sm"
        disabled={state.pending}
        tone={following ? "gray" : "primary"}
        onPress={toggle}
      />
    );
  }
  const Icon = following ? UserRoundMinus : UserPlus;
  return (
    <PostMenuRow
      icon={Icon}
      label={label}
      pending={state.pending}
      onPress={toggle}
    />
  );
}
