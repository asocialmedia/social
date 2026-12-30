import type { ExternalPost } from "@asm/protocols/contracts";
import { useRouter } from "expo-router";
import { Heart } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import type { StyleProp, TextStyle } from "react-native";
import { z } from "zod";

import { toast } from "@/components/feedback/toast";
import { useSessionContext } from "@/features/auth/state/session";
import { blueskyConnectionSchema } from "@/features/network/lib/bluesky-connection";
import { networkRequest } from "@/features/network/lib/network-api";
import { useMastodonConnection } from "@/features/network/state/use-mastodon-connection";
import {
  invalidateProtocolResources,
  useProtocolResource,
} from "@/features/network/state/use-protocol-resource";
import { formatNumber } from "@/lib/format/format-number";
import { useAppTheme } from "@/theme";

import { MastodonActions } from "./mastodon-actions";
import { ActionLabel } from "./post-actions";

const likeSchema = z.object({
  liked: z.boolean(),
  likes: z.number().nullable(),
});
export function ExternalLikeAction(props: LikeProps) {
  if (props.post.source === "mastodon") {
    return <MastodonLikeAction {...props} />;
  }
  return <BlueskyLikeAction {...props} />;
}
interface LikeProps {
  post: ExternalPost;
  size?: number;
  color?: string;
  labelStyle?: StyleProp<TextStyle>;
}
function MastodonLikeAction(props: LikeProps) {
  const { user } = useSessionContext();
  const account = useMastodonConnection(user?.id);
  const connected = Boolean(user && account.data?.connected && !account.error);
  return (
    <MastodonFavourite
      key={JSON.stringify([
        props.post.id,
        user?.id,
        connected,
        account.data?.handle,
      ])}
      {...props}
      connected={connected}
    />
  );
}
function MastodonFavourite({
  connected,
  ...props
}: LikeProps & { connected: boolean }) {
  const [open, setOpen] = useState(false);
  const [liked, setLiked] = useState(false);
  const count = props.post.upstreamCounts.likes ?? null;
  return (
    <>
      <LikeButton
        {...props}
        label={`${connected ? "Mastodon actions" : "Mastodon actions unavailable"}, ${count ?? "unknown"} favourites`}
        count={count}
        disabled={!connected}
        dimHeart={!connected}
        liked={liked}
        onPress={() => setOpen(true)}
      />
      {open ? (
        <MastodonActions
          post={props.post}
          close={() => setOpen(false)}
          onFavourite={setLiked}
        />
      ) : null}
    </>
  );
}
function BlueskyLikeAction(props: LikeProps) {
  const { post } = props;
  const { user } = useSessionContext();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [optimistic, setOptimistic] = useState<z.infer<
    typeof likeSchema
  > | null>(null);
  const connection = useProtocolResource(
    `bluesky-connection:${user?.id ?? "guest"}`,
    async (signal) =>
      blueskyConnectionSchema.parse(
        await networkRequest("/api/protocols/bluesky/likes", { signal })
      ),
    Boolean(user)
  );
  const canLike = Boolean(user && connection.data?.canLike);
  const key = `bluesky-like:${user?.id ?? "guest"}:${connection.data?.did ?? ""}:${post.id}`;
  const query = useProtocolResource(
    key,
    async (signal) =>
      likeSchema.parse(
        await networkRequest(
          `/api/protocols/bluesky/likes?${new URLSearchParams({ uri: post.id })}`,
          { signal }
        )
      ),
    canLike
  );
  const [seed, setSeed] = useState({ data: query.data, key });
  if (seed.key !== key || seed.data !== query.data) {
    setSeed({ data: query.data, key });
    setOptimistic(null);
  }
  const state = canLike ? (optimistic ?? query.data) : null;
  const liked = state?.liked ?? false;
  const count = state?.likes ?? post.upstreamCounts.likes ?? null;
  const toggle = async () => {
    if (!user) {
      router.push("/login");
      return;
    }
    if (!canLike) {
      router.push("/settings?tab=account&section=settings-bluesky-connection");
      return;
    }
    if (query.error) {
      await query.refetch();
      return;
    }
    if (pending || query.loading) {
      return;
    }
    setPending(true);
    setOptimistic({
      liked: !liked,
      likes: count === null ? null : Math.max(0, count + (liked ? -1 : 1)),
    });
    try {
      const next = likeSchema.parse(
        await networkRequest("/api/protocols/bluesky/likes", {
          body: JSON.stringify({ active: !liked, uri: post.id }),
          method: "POST",
        })
      );
      setOptimistic(next);
      invalidateProtocolResources(key);
      await query.refetch();
    } catch (error) {
      setOptimistic(null);
      toast({
        title:
          error instanceof Error
            ? error.message
            : "Couldn't sync your Bluesky like",
        variant: "destructive",
      });
    }
    setPending(false);
  };
  let label = "Connect Bluesky to like";
  if (canLike) {
    label = liked ? "Unlike on Bluesky" : "Like on Bluesky";
  }
  if (canLike && query.error) {
    label = "Retry Bluesky like";
  }
  return (
    <LikeButton
      {...props}
      count={count}
      dimHeart={!canLike}
      label={label}
      liked={liked}
      disabled={pending}
      onPress={() => {
        void toggle();
      }}
    />
  );
}
function LikeButton({
  count,
  dimHeart = false,
  label,
  liked = false,
  disabled = false,
  size = 16,
  color,
  labelStyle,
  onPress,
}: LikeProps & {
  count: number | null;
  dimHeart?: boolean;
  label: string;
  liked?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{
        checked: liked,
        disabled,
      }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={(event) => {
        event.stopPropagation();
        onPress();
      }}
      hitSlop={6}
    >
      <View
        className="flex-row items-center gap-1"
        onStartShouldSetResponder={disabled ? () => true : undefined}
      >
        <Heart
          color={liked ? "#f43f5e" : (color ?? theme.dividerText)}
          fill={liked ? "#f43f5e" : "none"}
          opacity={dimHeart ? 0.5 : 1}
          size={size}
        />
        <ActionLabel color={color} style={labelStyle}>
          {count === null ? "—" : formatNumber(count)}
        </ActionLabel>
      </View>
    </Pressable>
  );
}
