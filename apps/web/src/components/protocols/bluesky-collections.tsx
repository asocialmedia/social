"use client";

import {
  blueskyCollection,
  collectionEndpoint,
  collectionPath,
  externalPostSchema,
  generatorDetails,
  togglePackMember,
  importStarterPack,
  starterPackPreview,
} from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { Checkbox } from "@asm/ui/shadui/checkbox";
import { Input } from "@asm/ui/shadui/input";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Eye,
  Layers,
  Link2,
  Pin,
  PinOff,
  Plus,
  UsersRound,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import { useSession } from "@/app/(main)/session-provider";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { readProtocolResource } from "@/lib/protocols/read-resource";

import { BlueskyIcon } from "./bluesky-icon";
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
  const [sample, setSample] = useState("");
  const active = sample || (pins.includes(selected) ? selected : pins[0]);
  const [adding, setAdding] = useState(false);
  const [mode, setMode] = useState<"feed" | "pack">("feed");
  const [members, setMembers] = useState(new Set<string>());
  const [expanded, setExpanded] = useState(false);
  const editing = !pins.length || adding;
  const target = blueskyCollection(value);
  const isPack = mode === "pack";
  let help = isPack
    ? "Review the accounts before following them in ASM."
    : "Paste a bsky.app link or AT URI to preview posts before pinning.";
  if (value.trim() && !target) {
    help = "Paste a bsky.app feed or Starter Pack link, or an AT URI.";
  }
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

  function changeValue(input: string) {
    setValue(input);
    setPreview(undefined);
    setMessage("");
    setExpanded(false);
    setSample("");
    const kind = blueskyCollection(input)?.kind;
    if (kind) {
      setMode(kind);
    }
  }
  function select(uri: string) {
    setSelected(uri);
    setAdding(false);
    changeValue("");
  }
  function pin(uri: string) {
    if (pins.includes(uri)) {
      select(uri);
      return;
    }
    if (pins.length >= 10) {
      setMessage("Unpin a feed before adding another.");
      return;
    }
    network.save({ ...preferences, blueskyFeeds: [...pins, uri] }, () =>
      select(uri)
    );
  }
  async function add() {
    if (!target || busy) {
      return;
    }
    setMessage("");
    if (target.kind === "feed") {
      if (pins.includes(target.uri)) {
        select(target.uri);
        return;
      }
      setSample(target.uri);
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
      setMembers(new Set(pack.members.map((member) => member.id)));
    } catch {
      setMessage(
        "Couldn’t read this Starter Pack. Check the link and try again."
      );
    }
    setBusy(false);
  }

  async function follow() {
    if (!preview || !members.size || busy) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const remaining = await importStarterPack(
        {
          ...preview,
          members: preview.members.filter((member) => members.has(member.id)),
        },
        importRequest,
        setMessage,
        controller.signal
      );
      setPreview(remaining);
      if (remaining) {
        setMembers(new Set(remaining.members.map((member) => member.id)));
      } else {
        setValue("");
        setExpanded(false);
      }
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
      <Card className="m-4 flex min-w-0 flex-col gap-4 rounded-2xl! p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <span className="bluesky-3d-surface flex size-10 shrink-0 items-center justify-center rounded-xl">
            <BlueskyIcon tooltip={false} className="size-6 text-white" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">My feeds</h2>
            <p className="text-muted-foreground text-xs">
              {pins.length} of 10 pinned
              <span className="hidden sm:inline"> · Synced across devices</span>
            </p>
          </div>
          {pins.length ? (
            <Button
              type="button"
              size="sm"
              variant="surface"
              aria-expanded={editing}
              disabled={busy || network.isSaving}
              onClick={() => {
                setAdding(!editing);
                changeValue("");
              }}
            >
              {editing ? (
                <>
                  <X />
                  Close
                </>
              ) : (
                <>
                  <Plus />
                  Add
                </>
              )}
            </Button>
          ) : null}
        </div>
        {editing ? (
          <div className="flex min-w-0 flex-col gap-3">
            <fieldset
              className="well-3d grid grid-cols-2 gap-1 rounded-xl p-1"
              aria-label="Add to your network"
            >
              {(["feed", "pack"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  disabled={busy || network.isSaving}
                  aria-pressed={mode === kind}
                  onClick={() => {
                    if (mode !== kind) {
                      setMode(kind);
                      changeValue("");
                    }
                  }}
                  className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-1 text-xs font-semibold sm:text-sm ${mode === kind ? "segment-3d-bluesky" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {kind === "feed" ? (
                    <>
                      <Layers className="size-4" />
                      Custom feed
                    </>
                  ) : (
                    <>
                      <UsersRound className="size-4" />
                      Starter Pack
                    </>
                  )}
                </button>
              ))}
            </fieldset>
            <form
              className="flex min-w-0 flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!preview && !sample) {
                  void add();
                }
              }}
            >
              <label htmlFor="collection-link" className="text-sm font-medium">
                {isPack ? "Starter Pack link" : "Public feed link"}
              </label>
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <div className="relative min-w-0 flex-[1_1_14rem]">
                  <Link2 className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4" />
                  <Input
                    id="collection-link"
                    className="h-10 pl-9"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={busy || network.isSaving}
                    maxLength={2300}
                    aria-describedby="collection-help"
                    placeholder={
                      isPack
                        ? "https://bsky.app/starter-pack/…"
                        : "https://bsky.app/profile/…/feed/…"
                    }
                    value={value}
                    onChange={(event) => changeValue(event.target.value)}
                  />
                </div>
                {!preview && !sample ? (
                  <Button
                    type="submit"
                    className="h-10 flex-auto rounded-xl sm:flex-none"
                    variant="bluesky"
                    disabled={
                      !target || !network.ready || network.isSaving || busy
                    }
                  >
                    <Eye className="size-4" />
                    {busy ? "Loading…" : "Preview"}
                  </Button>
                ) : null}
              </div>
              <p id="collection-help" className="text-muted-foreground text-xs">
                {help}
              </p>
            </form>
            {preview ? (
              <div className="well-3d flex min-w-0 flex-col gap-3 rounded-xl p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold wrap-anywhere">
                      {preview.name}
                    </h3>
                    <p className="text-muted-foreground text-xs">
                      {members.size} of {preview.members.length} new accounts
                      selected
                    </p>
                  </div>
                  {preview.members.length ? (
                    <Button
                      type="button"
                      variant="surface"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        setMembers(
                          members.size
                            ? new Set()
                            : new Set(
                                preview.members.map((member) => member.id)
                              )
                        )
                      }
                    >
                      {members.size ? "Clear" : "Select all"}
                    </Button>
                  ) : null}
                </div>
                <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                  {preview.members
                    .slice(0, expanded ? undefined : 6)
                    .map((member) => (
                      <label
                        key={member.id}
                        className="surface-3d flex min-w-0 cursor-pointer items-center gap-2 rounded-xl! px-3 py-2 text-sm"
                      >
                        <Checkbox
                          disabled={busy}
                          checked={members.has(member.id)}
                          onCheckedChange={() =>
                            setMembers((current) =>
                              togglePackMember(current, member.id)
                            )
                          }
                        />
                        <span className="truncate" title={member.handle}>
                          @{member.handle}
                        </span>
                      </label>
                    ))}
                </div>
                {preview.members.length > 6 ? (
                  <button
                    className="text-primary self-start text-xs font-semibold"
                    type="button"
                    onClick={() => setExpanded(!expanded)}
                  >
                    {expanded
                      ? "Show fewer"
                      : `Show all ${preview.members.length} accounts`}
                  </button>
                ) : null}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-muted-foreground flex-1 text-xs">
                    Only in ASM · 100 external follows per account
                  </p>
                  <Button
                    type="button"
                    variant="premium"
                    disabled={busy || !members.size}
                    onClick={() => {
                      void follow();
                    }}
                  >
                    <UsersRound />
                    {busy ? "Following…" : "Follow in ASM"}
                  </Button>
                </div>
              </div>
            ) : null}
            {sample ? (
              <div className="well-3d flex flex-wrap items-center gap-3 rounded-xl p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {generatorDetails(sample).title}
                  </p>
                  <p className="text-muted-foreground truncate text-xs">
                    {generatorDetails(sample).creator}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="premium"
                  disabled={network.isSaving || !feed.data}
                  onClick={() => pin(sample)}
                >
                  <Pin />
                  Pin feed
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
        {message ? (
          <output className="chip-3d rounded-xl! px-3 py-2 text-sm">
            {message}
          </output>
        ) : null}
        {network.error ? (
          <p role="alert" className="text-destructive text-sm">
            Couldn’t sync your feeds. Try again.
          </p>
        ) : null}
        {pins.length ? (
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold">
              <Pin className="size-3.5" />
              Pinned feeds
            </h3>
            {pins.map((uri) => {
              const current = uri === active;
              const { title, creator } = generatorDetails(uri);
              return (
                <div
                  key={uri}
                  className={`flex min-w-0 items-center gap-2 rounded-xl! p-2 ${current ? "well-3d" : "surface-3d"}`}
                >
                  <button
                    type="button"
                    aria-pressed={current}
                    disabled={busy || network.isSaving}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() => select(uri)}
                  >
                    <span
                      className={`grid size-9 shrink-0 place-items-center rounded-xl! ${current ? "bluesky-3d-surface" : "chip-3d text-muted-foreground"}`}
                    >
                      <Layers className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">
                        {title}
                      </span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {creator}
                      </span>
                    </span>
                    {current ? (
                      <Check
                        aria-hidden
                        className="size-4 shrink-0 text-sky-500"
                      />
                    ) : null}
                  </button>
                  <button
                    type="button"
                    disabled={busy || network.isSaving}
                    title="Unpin feed"
                    aria-label={`Unpin ${title} by ${creator}`}
                    className="icon-btn-3d grid size-9 shrink-0 place-items-center rounded-full"
                    onClick={() =>
                      network.save({
                        ...preferences,
                        blueskyFeeds: pins.filter((entry) => entry !== uri),
                      })
                    }
                  >
                    <PinOff className="size-4" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}
      </Card>
      {active ? (
        <div className="divide-border min-w-0 divide-y">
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
