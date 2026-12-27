"use client";

import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Info, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MouseEvent } from "react";
import { z } from "zod";

import { FeedErrorState } from "@/components/feeds/feed-error-state";
import { ProfileListAvatar } from "@/components/profile/profile-list-avatar";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { useToast } from "@/lib/gooey-toast";
import { blueskyProfilePath } from "@/lib/protocols/paths";
import { withViewTransition } from "@/lib/view-transition";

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

export function ExternalFollowingShortcut({
  embedded = false,
}: {
  embedded?: boolean;
} = {}) {
  const router = useRouter();
  const handleNavigate = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    withViewTransition(() => router.push("/network/bluesky/following"));
  };
  if (embedded) {
    return (
      <Link
        href="/network/bluesky/following"
        onClick={handleNavigate}
        className="group flex items-center gap-3.5 px-5 py-4 text-white transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/80 active:bg-white/15 sm:px-6"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/18 shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)]">
          <BlueskyIcon tooltip={false} className="size-4.5 text-white" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-white">
            Bluesky follows
          </span>
          <span className="block text-xs text-white/80">
            Manage accounts you follow in ASM
          </span>
        </span>
        <ChevronRight className="size-4.5 shrink-0 text-white/80 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
      </Link>
    );
  }
  return (
    <Link
      href="/network/bluesky/following"
      onClick={handleNavigate}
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
    <div className="space-y-4">
      <section className="surface-3d space-y-4 rounded-2xl! p-4 sm:p-5">
        {query.data?.authors.length ? (
          <div className="relative">
            <Search
              aria-hidden="true"
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            />
            <Input
              aria-label="Search followed accounts"
              className="premium-input h-10 rounded-xl pr-3 pl-10 text-sm"
              placeholder="Search by name or handle"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        ) : null}
        {needle && matches?.length === 0 ? (
          <output className="text-muted-foreground block py-4 text-center text-sm">
            No accounts match your search.
          </output>
        ) : null}
        {query.isPending ? (
          <p className="text-muted-foreground py-4 text-center text-sm">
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
          <p className="text-muted-foreground py-4 text-center text-sm">
            Visit a Bluesky profile in ASM and choose Follow.
          </p>
        ) : null}
        {matches && matches.length > 0 ? (
          <div className="divide-border/50 divide-y">
            {matches.map((author) => (
              <div
                className="hover:bg-accent/45 flex items-center justify-between gap-3 px-1 py-3 transition-colors"
                key={author.did}
              >
                <Link
                  className="flex min-w-0 flex-1 items-center gap-3 text-sm"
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
                  <span className="min-w-0 truncate leading-tight font-semibold">
                    {author.displayName || author.handle}
                    <span className="text-muted-foreground mt-0.5 block truncate text-xs font-normal">
                      @{author.handle}
                      {author.status === "active" ? "" : ` · ${author.status}`}
                    </span>
                  </span>
                </Link>
                <Button
                  className="h-8 shrink-0 px-3.5 text-xs font-medium"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(author.did)}
                  size="sm"
                  type="button"
                  variant="surface"
                >
                  Unfollow
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </section>
      {query.isSuccess && !needle ? (
        <div
          className="orange-3d-surface flex items-center gap-3 rounded-2xl! bg-linear-to-b from-[#ff9500] to-[#e65500] px-4 py-3.5 text-white sm:px-5"
          role="note"
        >
          <span className="chip-3d-on-brand flex size-8 shrink-0 items-center justify-center rounded-xl text-white">
            <Info aria-hidden="true" className="size-4" />
          </span>
          <p className="text-xs leading-relaxed font-medium text-white sm:text-sm">
            These follows stay in ASM even if you disconnect Bluesky.
          </p>
        </div>
      ) : null}
    </div>
  );
}
