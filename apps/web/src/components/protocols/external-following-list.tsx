"use client";

import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { z } from "zod";

import { FeedErrorState } from "@/components/feeds/feed-error-state";
import { ProfileListAvatar } from "@/components/profile/profile-list-avatar";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { useToast } from "@/lib/gooey-toast";
import { blueskyProfilePath } from "@/lib/protocols/paths";

import { BlueskyIcon } from "./bluesky-icon";

const authorsSchema = z.object({
  authors: z
    .array(
      z.object({
        did: z.string(),
        displayName: z.string(),
        handle: z.string(),
        status: z.string(),
      })
    )
    .max(100),
});

export function ExternalFollowingShortcut() {
  return (
    <Link
      href="/network/bluesky/following"
      className="surface-3d flex items-center gap-3 rounded-xl p-4"
    >
      <BlueskyIcon tooltip={false} className="size-6 shrink-0" />
      <span className="flex-1 font-semibold">
        Bluesky follows
        <span className="text-muted-foreground block text-sm font-normal">
          Manage accounts you follow in ASM
        </span>
      </span>
      <ChevronRight className="text-muted-foreground size-5" />
    </Link>
  );
}
export function ExternalFollowingList() {
  const { user, goToLogin } = useRequireAuth();
  const [search, setSearch] = useState("");
  const client = useQueryClient();
  const { toast } = useToast();
  const queryKey = ["external-follows", user?.id ?? "guest"];
  const query = useQuery({
    enabled: Boolean(user),
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/protocols/bluesky/follows", {
        signal,
      });
      if (!response.ok) {
        throw new Error("Couldn't load followed accounts");
      }
      return authorsSchema.parse(await response.json());
    },
    queryKey,
  });
  const remove = useMutation({
    mutationFn: async (did: string) => {
      const response = await fetch("/api/protocols/bluesky/follows", {
        body: JSON.stringify({ active: false, actor: did }),
        headers: { "content-type": "application/json" },
        method: "POST",
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw new Error("Couldn't unfollow. Please try again.");
      }
      return did;
    },
    onError: (error) => toast({ title: error.message, variant: "destructive" }),
    onSuccess: async (did) => {
      toast({
        description: "Removed from your asocialmedia follows.",
        title: "Unfollowed",
      });
      window.dispatchEvent(new Event("network:learned"));
      client.setQueryData(["external-follow", user?.id, did], {
        following: false,
      });
      await Promise.all([
        client.invalidateQueries({ queryKey }),
        client.invalidateQueries({ queryKey: ["bluesky-following"] }),
        client.invalidateQueries({ queryKey: ["bluesky-discovery"] }),
      ]);
    },
  });
  if (!user) {
    return (
      <Button variant="premium" onClick={goToLogin}>
        Sign in to manage follows
      </Button>
    );
  }
  const needle = search.trim().toLowerCase();
  const matches = query.data?.authors.filter((author) =>
    `${author.displayName} @${author.handle}`.toLowerCase().includes(needle)
  );
  return (
    <section className="surface-3d space-y-4 rounded-xl p-4">
      {query.data?.authors.length ? (
        <Input
          aria-label="Search followed accounts"
          type="search"
          placeholder="Search by name or handle"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      {needle && matches?.length === 0 ? (
        <output>No accounts match your search.</output>
      ) : null}
      {query.isPending ? (
        <p className="text-muted-foreground text-sm">
          Loading followed accounts…
        </p>
      ) : null}
      {query.isError ? (
        <FeedErrorState
          message="Couldn't load followed Bluesky accounts."
          isRetrying={query.isFetching}
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : null}
      {query.data?.authors.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Visit a Bluesky profile in ASM and choose Follow.
        </p>
      ) : null}
      {matches?.map((author) => (
        <div
          className="flex items-center justify-between gap-3"
          key={author.did}
        >
          <Link
            className="flex min-w-0 items-center gap-3 text-sm"
            href={blueskyProfilePath(author.did)}
          >
            <ProfileListAvatar
              user={{
                avatarUrl: null,
                id: author.did,
                source: "bluesky",
                status: author.status,
                username: author.handle,
              }}
            />
            <span className="truncate font-semibold">
              {author.displayName || author.handle}
              <span className="text-muted-foreground block truncate text-xs">
                @{author.handle}
                {author.status === "active" ? "" : ` · ${author.status}`}
              </span>
            </span>
          </Link>
          <Button
            variant="ghost"
            className="btn-3d-gray shrink-0 rounded-full text-xs"
            disabled={remove.isPending}
            onClick={() => remove.mutate(author.did)}
          >
            Unfollow
          </Button>
        </div>
      ))}
      {query.isSuccess && !needle ? (
        <p className="text-muted-foreground text-center text-sm">
          These follows stay in ASM even if you disconnect Bluesky.
        </p>
      ) : null}
    </section>
  );
}
