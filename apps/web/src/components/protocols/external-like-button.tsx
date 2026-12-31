"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@asm/ui/shadui/tooltip";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Heart } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useInView } from "react-intersection-observer";
import { z } from "zod";

import { useSession } from "@/app/(main)/session-provider";
import { trackNetworkAction } from "@/components/recommendations/recommendation-tracker";
import { useToast } from "@/lib/gooey-toast";
import { cn, formatNumber } from "@/lib/utils";

import { BlueskyIcon } from "./bluesky-icon";
import { MastodonActions } from "./mastodon-actions";
import { useMastodonConnection } from "./use-mastodon-connection";

const settingsHref = "/settings?tab=account#settings-bluesky-connection";
const connectionSchema = z.object({
  canLike: z.boolean(),
  canReply: z.boolean(),
  connected: z.boolean(),
  did: z.string().nullable(),
});
const likeSchema = z.object({
  liked: z.boolean(),
  likes: z.number().nonnegative().nullable(),
});

export function ExternalLikeButton(
  props: Parameters<typeof BlueskyLikeButton>[0]
) {
  if (props.post.source === "mastodon") {
    return <MastodonLikeAction {...props} />;
  }
  return <BlueskyLikeButton {...props} />;
}
function MastodonLikeAction(props: Parameters<typeof BlueskyLikeButton>[0]) {
  const { user } = useSession();
  const { ref, inView } = useInView({
    rootMargin: "200px",
    triggerOnce: true,
    fallbackInView: true,
  });
  const account = useMastodonConnection(user?.id, {
    enabled: props.interactive !== false && inView,
    staleTime: 30_000,
  });
  const connected = Boolean(
    user && account.data?.connected && !account.isError
  );
  return (
    <MastodonHeart
      key={JSON.stringify([
        props.post.id,
        user?.id,
        account.data?.handle,
        connected,
      ])}
      {...props}
      interactive={props.interactive !== false && connected}
      buttonRef={ref}
    />
  );
}

function MastodonHeart({
  post,
  className,
  iconClassName,
  interactive,
  buttonRef,
}: Parameters<typeof BlueskyLikeButton>[0] & {
  buttonRef: (node: Element | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [liked, setLiked] = useState(false);
  const count = post.upstreamCounts.likes ?? null;
  const label = interactive
    ? "Mastodon actions"
    : "Mastodon actions unavailable";
  return (
    <>
      <button
        type="button"
        ref={buttonRef}
        disabled={!interactive}
        title={
          interactive
            ? "Favourite, boost, follow or reply on Mastodon"
            : "A connected Mastodon account is required"
        }
        aria-haspopup={interactive ? "dialog" : undefined}
        aria-label={`${label}, ${count ?? "unknown"} favourites`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
        className={cn(
          "text-muted-foreground focus-visible:ring-ring inline-flex items-center justify-center gap-1 rounded-full px-1.5 py-1 text-xs font-semibold tabular-nums outline-none focus-visible:ring-2",
          className
        )}
      >
        <Heart
          aria-hidden
          className={cn(
            "size-4 sm:size-4.5",
            !interactive && "opacity-50",
            liked && "fill-current text-rose-500",
            iconClassName
          )}
        />
        <span>{count === null ? "—" : formatNumber(count)}</span>
      </button>
      {interactive && open ? (
        <MastodonActions
          post={post}
          close={() => setOpen(false)}
          onFavourite={setLiked}
        />
      ) : null}
    </>
  );
}

function BlueskyLikeButton({
  post,
  className,
  iconClassName,
  interactive = true,
}: {
  post: ExternalPost;
  className?: string;
  iconClassName?: string;
  interactive?: boolean;
}) {
  const { user } = useSession();
  const router = useRouter();
  const client = useQueryClient();
  const { toast } = useToast();
  const { ref, inView } = useInView({ rootMargin: "200px", triggerOnce: true });
  const viewer = user?.id ?? "guest";
  const connection = useQuery({
    enabled: interactive && Boolean(user) && inView,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/protocols/bluesky/likes", {
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        throw new Error("Couldn't check Bluesky connection");
      }
      return connectionSchema.parse(await response.json());
    },
    queryKey: ["bluesky-connection", viewer],
    staleTime: 30_000,
  });
  const key = ["bluesky-like", viewer, connection.data?.did, post.id];
  const canLike = Boolean(user && connection.data?.canLike);
  const state = useQuery({
    enabled: interactive && canLike && inView,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `/api/protocols/bluesky/likes?${new URLSearchParams({ uri: post.id })}`,
        { cache: "no-store", signal }
      );
      if (!response.ok) {
        throw new Error("Couldn't load your Bluesky like");
      }
      return likeSchema.parse(await response.json());
    },
    queryKey: key,
    retry: false,
    staleTime: 30_000,
  });
  const mutation = useMutation<
    z.infer<typeof likeSchema>,
    Error,
    boolean,
    { previous: z.infer<typeof likeSchema> | undefined }
  >({
    mutationFn: async (active: boolean) => {
      const response = await fetch("/api/protocols/bluesky/likes", {
        body: JSON.stringify({ active, uri: post.id }),
        headers: { "content-type": "application/json" },
        method: "POST",
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw new Error(
          response.status === 409
            ? "Reconnect Bluesky in settings to enable likes."
            : "Couldn't sync your like to Bluesky. Please try again."
        );
      }
      return likeSchema.parse(await response.json());
    },
    mutationKey: key,
    onError: (error, _active, context) => {
      if (context?.previous) {
        client.setQueryData(key, context.previous);
      } else {
        void client.resetQueries({ exact: true, queryKey: key });
      }
      toast({ title: error.message, variant: "destructive" });
    },
    onMutate: async (active) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<z.infer<typeof likeSchema>>(key);
      const liked = previous?.liked ?? false;
      const likes = previous?.likes ?? post.upstreamCounts.likes ?? null;
      client.setQueryData(key, {
        liked: active,
        likes:
          likes === null
            ? null
            : Math.max(0, likes + Number(active) - Number(liked)),
      });
      return { previous };
    },
    onSuccess: (next) => {
      client.setQueryData(key, next);
      toast({
        description: next.liked
          ? "Your like was synced to Bluesky."
          : "Your Bluesky like was removed.",
        title: next.liked ? "Liked on Bluesky" : "Like removed",
      });
      if (next.liked) {
        trackNetworkAction(post.id, "VOTE");
      }
    },
  });
  const pending = useIsMutating({ mutationKey: key }) > 0;
  const liked = state.data?.liked ?? false;
  const count = state.data?.likes ?? post.upstreamCounts.likes ?? null;
  const countText = count === null ? "—" : formatNumber(count);
  const checking =
    (Boolean(user) && connection.isLoading) || (canLike && state.isLoading);
  let label = connection.data?.connected
    ? "Reconnect Bluesky to like"
    : "Connect Bluesky to like";
  if (canLike) {
    label = liked ? "Unlike on Bluesky" : "Like on Bluesky";
  }
  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            data-bluesky-like
            aria-label={`${label}, ${countText} likes`}
            aria-pressed={canLike ? liked : undefined}
            className={cn(
              "text-muted-foreground focus-visible:ring-ring inline-flex items-center justify-center gap-1 rounded-full px-1.5 py-1 text-xs font-semibold tabular-nums transition-colors outline-none focus-visible:ring-2 disabled:opacity-50",
              canLike && liked && "text-rose-500",
              className
            )}
            disabled={
              !interactive || checking || pending || (canLike && state.isError)
            }
            onClick={(event) => {
              event.stopPropagation();
              if (canLike) {
                mutation.mutate(!liked);
              } else {
                router.push(settingsHref);
              }
            }}
            ref={ref}
            type="button"
          >
            <Heart
              aria-hidden
              className={cn(
                "size-4 sm:size-4.5",
                liked && canLike && "fill-current",
                !canLike && "opacity-50",
                iconClassName
              )}
            />
            <span>{countText}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent
          className={cn(
            "max-w-64 space-y-3 p-4",
            // The unconnected state is a Bluesky surface, so it wears the brand's
            // own 3D recipe (blue fill, dark blue ring, bright inner lip) rather
            // than a flat blue slab with a border utility on top.
            !canLike && "bluesky-3d-surface border-0 text-white"
          )}
          onClick={(event) => event.stopPropagation()}
        >
          {canLike ? null : (
            <BlueskyIcon className="size-7 text-white" tooltip={false} />
          )}
          <p className="text-sm">
            {canLike
              ? "Likes sync with your connected Bluesky account."
              : "Liking works when your Bluesky account is connected."}
          </p>
          {canLike ? null : (
            <Button
              asChild
              className="btn-3d-on-brand h-9 w-full border-0"
              size="sm"
              variant="ghost"
            >
              <Link href={settingsHref}>
                {connection.data?.connected
                  ? "Reconnect Bluesky"
                  : "Connect Bluesky"}
              </Link>
            </Button>
          )}
          {canLike && state.isError ? (
            <Button
              size="sm"
              onClick={() => {
                void state.refetch();
              }}
            >
              Retry
            </Button>
          ) : null}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
