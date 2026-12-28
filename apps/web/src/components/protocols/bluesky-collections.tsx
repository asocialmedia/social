"use client";

import {
  blueskyCollection,
  collectionEndpoint,
  collectionPath,
  externalPostSchema,
  generatorTitle,
  importStarterPack,
  starterPackPreview,
} from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { Input } from "@asm/ui/shadui/input";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import { useSession } from "@/app/(main)/session-provider";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { readProtocolResource } from "@/lib/protocols/read-resource";

import { BlueskyPostCard } from "./bluesky-post-card";

const feedPage = z.object({
  items: z.array(externalPostSchema).max(25),
  cursor: z.string().nullable(),
});

async function importRequest(path: string, init: RequestInit) {
  const response = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json" },
  });
  if (!response.ok) {
    throw new Error("Import failed");
  }
  return response.json();
}

export function BlueskyCollections() {
  const { user } = useSession();
  return <ViewerCollections key={user?.id ?? "guest"} />;
}

function ViewerCollections() {
  const { user } = useSession();
  const network = useNetworkSettings({ optimistic: true });
  const { preferences } = network.settings;
  const pins = preferences.blueskyFeeds ?? [];
  const [value, setValue] = useState("");
  const [selected, setSelected] = useState(useSearchParams().get("feed") ?? "");
  const active = pins.includes(selected) ? selected : pins[0];
  const [preview, setPreview] = useState<z.infer<typeof starterPackPreview>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  const client = useQueryClient();
  useEffect(() => () => pending.current?.abort(), []);
  const feed = useInfiniteQuery({
    queryKey: ["generator", user?.id, network.scope, active],
    enabled: Boolean(user && network.ready && active),
    initialPageParam: null as string | null,
    getNextPageParam: (page: z.infer<typeof feedPage>) =>
      page.cursor ?? undefined,
    queryFn: async ({ pageParam, signal }) =>
      feedPage.parse(
        await readProtocolResource(
          collectionPath(active ?? "", pageParam),
          signal
        )
      ),
    retry: false,
  });
  const posts = [
    ...new Map(
      feed.data?.pages
        .flatMap((page) => page.items)
        .map((post) => [post.id, post])
    ).values(),
  ];
  if (!user) {
    return (
      <p className="p-4">Sign in to pin feeds and import Starter Packs.</p>
    );
  }

  async function add() {
    const target = blueskyCollection(value);
    if (!target) {
      setMessage("Paste an AT URI or a bsky.app feed or Starter Pack link.");
      return;
    }
    setMessage("");
    if (target.kind === "feed") {
      if (!pins.includes(target.uri)) {
        if (pins.length >= 10) {
          setMessage("Unpin a feed before adding another.");
          return;
        }
        network.save({ ...preferences, blueskyFeeds: [...pins, target.uri] });
      }
      setSelected(target.uri);
      setValue("");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const pack = starterPackPreview.parse(
        await readProtocolResource(
          `${collectionEndpoint}?${new URLSearchParams({ pack: target.uri })}`,
          controller.signal
        )
      );
      setPreview(pack);
    } catch {
      setMessage(
        "Couldn’t read this Starter Pack. Check the link and try again."
      );
    }
    setBusy(false);
  }

  async function follow() {
    if (!preview) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      await importStarterPack(
        preview,
        importRequest,
        setMessage,
        controller.signal
      );
      setPreview(undefined);
      setValue("");
    } catch {
      setMessage(
        "Import paused. Existing follows are saved. Retry to continue."
      );
    }
    setBusy(false);
    for (const key of [
      "external-follow",
      "external-follows",
      "bluesky-following",
      "bluesky-discovery",
      "discovery-suggestions",
    ]) {
      void client.invalidateQueries({ queryKey: [key] });
    }
  }
  return (
    <>
      <Card className="m-4 gap-3 p-4">
        <h2 className="text-sm font-semibold">
          Pin a feed or import a Starter Pack
        </h2>
        <p className="text-muted-foreground text-xs">
          Use a public feed or Starter Pack link from bsky.app, or paste its AT
          URI. Pins sync across your devices.
        </p>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <Input
            aria-label="Bluesky link or AT URI"
            autoCapitalize="none"
            disabled={busy}
            maxLength={2300}
            placeholder="at://… or https://bsky.app/…"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setPreview(undefined);
              setMessage("");
            }}
          />
          <Button
            type="submit"
            variant="premium"
            disabled={
              !value.trim() || !network.ready || network.isSaving || busy
            }
          >
            {blueskyCollection(value)?.kind === "feed" ? "Pin" : "Preview"}
          </Button>
        </form>
        {preview ? (
          <div className="space-y-2 text-sm">
            <p className="font-semibold">
              {preview.name} · {preview.members.length} new accounts
            </p>
            <p className="text-muted-foreground max-h-28 overflow-y-auto text-xs">
              {preview.members.map((member) => `@${member.handle}`).join(", ")}
            </p>
            <p className="text-xs">
              Follows only in ASM. Your account can follow up to 100 external
              accounts.
            </p>
            <Button
              variant="premium"
              disabled={busy || !preview.members.length}
              onClick={() => follow()}
            >
              Follow in ASM
            </Button>
          </div>
        ) : null}
        {message ? <output className="text-sm">{message}</output> : null}
        {pins.map((uri) => (
          <div key={uri} className="flex items-center gap-2">
            <Button
              variant={active === uri ? "premium" : "surface"}
              className="min-w-0 flex-1 justify-start"
              aria-pressed={active === uri}
              onClick={() => setSelected(uri)}
            >
              <span className="truncate">{generatorTitle(uri)}</span>
            </Button>
            <Button
              variant="ghost"
              disabled={network.isSaving}
              onClick={() =>
                network.save({
                  ...preferences,
                  blueskyFeeds: pins.filter((pin) => pin !== uri),
                })
              }
            >
              Unpin
            </Button>
          </div>
        ))}
      </Card>
      {active ? (
        <div className="divide-border divide-y">
          {feed.isPending ? <p className="p-4">Loading feed…</p> : null}
          {posts.map((post) => (
            <BlueskyPostCard key={post.id} post={post} />
          ))}
          {feed.isError ? (
            <div className="space-y-2 p-4">
              <p>Couldn’t load this feed. Only public feeds are supported.</p>
              <Button
                variant="surface"
                onClick={() =>
                  feed.isFetchNextPageError
                    ? feed.fetchNextPage()
                    : feed.refetch()
                }
              >
                Retry
              </Button>
            </div>
          ) : null}
          {!feed.isError && !feed.isPending && !posts.length ? (
            <p className="p-4">No visible posts on this page.</p>
          ) : null}
          {feed.hasNextPage && !feed.isError ? (
            <Button
              variant="surface"
              className="m-4"
              disabled={feed.isFetching}
              onClick={() => feed.fetchNextPage()}
            >
              Load more
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
