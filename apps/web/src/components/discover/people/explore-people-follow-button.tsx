"use client";

import type { ExplorePerson } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";

import { useFollowStateStore } from "@/components/layouts/user/client/follow-state";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import {
  useFollowUserMutation,
  useUnfollowUserMutation,
} from "@/hooks/users/user-mutations";
import { useToast } from "@/lib/gooey-toast";
import { cn } from "@/lib/utils";

const externalFollowResponseSchema = z.object({ following: z.boolean() });

interface PeopleFollowButtonProps {
  className?: string;
  followers: number;
  isFollowing: boolean;
  onStateChange?: (next: { followers: number; isFollowing: boolean }) => void;
  person: Pick<ExplorePerson, "displayName" | "handle" | "id" | "source">;
}

function getExternalFollowErrorMessage(body: unknown): string {
  if (body && typeof body === "object" && "error" in body) {
    if (body.error === "follow_limit") {
      return "You can follow up to 100 Bluesky accounts.";
    }
    if (body.error === "author_inactive") {
      return "This Bluesky account is no longer active.";
    }
    if (body.error === "author_blocked") {
      return "You can't follow this account.";
    }
    if (body.error === "tracking_capacity") {
      return "Bluesky following is temporarily at capacity.";
    }
  }
  return "Couldn't update follow. Please try again.";
}

export function PeopleFollowButton({
  className,
  followers,
  isFollowing,
  onStateChange,
  person,
}: PeopleFollowButtonProps) {
  const { goToLogin, isLoggedIn, user } = useRequireAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [revealUnfollow, setRevealUnfollow] = useState(false);

  const rollback = () => onStateChange?.({ followers, isFollowing });
  const followAsmMutation = useFollowUserMutation(rollback);
  const unfollowAsmMutation = useUnfollowUserMutation(rollback);
  const setUserFollowState = useFollowStateStore(
    (state) => state.setUserFollowState
  );

  const asmSharedPending =
    useIsMutating({
      mutationKey: ["author-follow"],
      predicate: (mutation) =>
        person.source === "asm" && mutation.state.variables === person.id,
    }) > 0;

  const blueskyMutationKey = [
    "external-follow-write",
    user?.id ?? "guest",
    person.id,
  ];
  const blueskySharedPending =
    useIsMutating({
      mutationKey: blueskyMutationKey,
      predicate: () => person.source === "bluesky",
    }) > 0;

  const blueskyMutation = useMutation({
    mutationFn: async (active: boolean) => {
      const response = await fetch("/api/protocols/bluesky/follows", {
        body: JSON.stringify({ active, actor: person.id }),
        headers: { "content-type": "application/json" },
        method: "POST",
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new Error(getExternalFollowErrorMessage(body));
      }
      return externalFollowResponseSchema.parse(await response.json());
    },
    mutationKey: blueskyMutationKey,
    onSuccess: async (next) => {
      toast({
        description: next.following
          ? "Posts from this Bluesky account can appear in Following."
          : "Removed from your asocialmedia follows.",
        title: next.following ? "Following in asocialmedia" : "Unfollowed",
      });
      window.dispatchEvent(new Event("network:learned"));
      queryClient.setQueryData(
        ["external-follow", user?.id ?? "guest", person.id],
        next
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["user"] }),
        queryClient.invalidateQueries({ queryKey: ["external-follows"] }),
        queryClient.invalidateQueries({ queryKey: ["profile-user-list"] }),
        queryClient.invalidateQueries({ queryKey: ["bluesky-following"] }),
        queryClient.invalidateQueries({ queryKey: ["discovery-suggestions"] }),
        queryClient.invalidateQueries({ queryKey: ["explore-people"] }),
      ]);
    },
  });

  if (person.source === "asm" && user?.id === person.id) {
    return null;
  }

  const isPending =
    asmSharedPending ||
    blueskySharedPending ||
    followAsmMutation.isPending ||
    unfollowAsmMutation.isPending ||
    blueskyMutation.isPending;

  const showUnfollow = isFollowing && revealUnfollow && !isPending;
  let label = "Follow";
  let variant: "premium" | "premium-neutral" | "danger-clean" = "premium";
  if (isFollowing) {
    label = "Following";
    variant = "premium-neutral";
  }
  if (showUnfollow) {
    label = "Unfollow";
    variant = "danger-clean";
  }
  if (isPending) {
    label = isFollowing ? "Following…" : "Follow…";
  }

  const handleClick = async () => {
    setRevealUnfollow(false);
    if (isPending) {
      return;
    }
    if (!isLoggedIn) {
      goToLogin();
      return;
    }

    const previous = { followers, isFollowing };
    const nextFollowing = !isFollowing;
    const optimisticFollowers =
      person.source === "bluesky"
        ? followers
        : Math.max(0, followers + (nextFollowing ? 1 : -1));
    onStateChange?.({
      followers: optimisticFollowers,
      isFollowing: nextFollowing,
    });

    if (person.source === "bluesky") {
      try {
        const result = await blueskyMutation.mutateAsync(nextFollowing);
        onStateChange?.({
          followers: previous.followers,
          isFollowing: result.following,
        });
      } catch (error) {
        onStateChange?.(previous);
        toast({
          title:
            error instanceof Error
              ? error.message
              : "Couldn't update follow. Please try again.",
          variant: "destructive",
        });
      }
      return;
    }

    try {
      const result = nextFollowing
        ? await followAsmMutation.mutateAsync(person.id)
        : await unfollowAsmMutation.mutateAsync(person.id);
      setUserFollowState(person.id, {
        followers: result.followers,
        isFollowing: result.isFollowedByUser,
        lastUpdated: Date.now(),
      });
      onStateChange?.({
        followers: result.followers,
        isFollowing: result.isFollowedByUser,
      });
    } catch {
      // The shared mutation rolls back before its settled refetch.
    }
  };

  let accessibleAction = "Follow";
  if (showUnfollow) {
    accessibleAction = "Unfollow";
  } else if (isFollowing) {
    accessibleAction = "Following";
  }

  return (
    <Button
      aria-label={`${accessibleAction} ${person.displayName}`}
      aria-pressed={isFollowing}
      className={cn(
        // text-xs! and rounded-full! override the utilities-layer btn-3d-gray
        // recipe, which hardcodes 16px type for the Following state.
        "w-full rounded-full! px-3 text-xs! font-semibold tracking-tight hover:transform-none",
        className
      )}
      disabled={isPending}
      onBlur={() => setRevealUnfollow(false)}
      onClick={() => {
        void handleClick();
      }}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) {
          setRevealUnfollow(true);
        }
      }}
      onPointerEnter={() => setRevealUnfollow(true)}
      onPointerLeave={() => setRevealUnfollow(false)}
      size="sm"
      type="button"
      variant={variant}
    >
      {label}
    </Button>
  );
}
