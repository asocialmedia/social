"use client";
// oxlint-disable react/todo -- The compiler lint does not yet support guarded async upload and cursor fetch handlers with cleanup.

import { isStickerSupportedMimeType, maxStickerInputBytes } from "@asm/media";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import addStickerArtwork from "@assets/general/zeph-add-sticker.webp";
import { Search, Star, X } from "lucide-react";
import Image from "next/image";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import KlipyGifPicker from "@/components/comments/composer/klipy-gif-picker";
import type { KlipyGif } from "@/components/comments/composer/klipy-gif-picker";
import { ZephLoader } from "@/components/layouts/feedback/zeph-loader";
import { toast } from "@/lib/gooey-toast";
import { uploadMediaFile } from "@/lib/media/media-upload-client";
import type { MessagePayload } from "@/lib/messages/crypto";
import { cn } from "@/lib/utils";

const stickerItemSchema = z.object({
  animated: z.boolean(),
  byteSize: z.number().int().nonnegative(),
  favorite: z.boolean(),
  height: z.number().int().positive().max(512),
  id: z.string(),
  mediaId: z.string(),
  name: z.string(),
  thumbnailUrl: z.string(),
  url: z.string(),
  width: z.number().int().positive().max(512),
});

const deliverySchema = z.object({
  animated: z.boolean(),
  height: z.number().int().positive().max(512),
  kind: z.enum(["gif", "image"]),
  mediaId: z.string(),
  url: z.string(),
  width: z.number().int().positive().max(512),
});

async function saveSource(mediaId: string, name: string) {
  const response = await fetch("/api/stickers", {
    body: JSON.stringify({
      mediaId,
      name,
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(errorMessage(body, "Sticker could not be saved"));
  }
  const result = z.object({ item: stickerItemSchema }).safeParse(body);
  if (!result.success) {
    throw new Error("Sticker could not be saved");
  }
  return result.data.item;
}
type StickerItem = z.infer<typeof stickerItemSchema>;
const collectionLabels = {
  mine: "My stickers",
  recent: "Recent",
  favorites: "Favorites",
  gifs: "GIFs",
};
type StickerCollection = "mine" | "recent" | "favorites";

function errorMessage(value: unknown, fallback: string): string {
  if (typeof value === "object" && value !== null && "error" in value) {
    const { error } = value;
    if (typeof error === "string") {
      return error;
    }
  }
  return fallback;
}

export function StickerPicker({
  active = true,
  canCreate,
  conversationId,
  disabled,
  incognitoSessionId,
  onSend,
  onSelectSticker,
  replyTarget,
}: {
  active?: boolean;
  canCreate: boolean;
  conversationId: string;
  disabled: boolean;
  incognitoSessionId?: string;
  onSend: (payload: MessagePayload) => Promise<boolean>;
  onSelectSticker?: (
    stickerId: string,
    operationId: string
  ) => Promise<boolean>;
  replyTarget: { id: string; senderId: string } | null;
}) {
  const [showGifs, setShowGifs] = useState(false);
  const [gifQuery, setGifQuery] = useState("");
  const [collection, setCollection] = useState<StickerCollection>("mine");
  const [items, setItems] = useState<StickerItem[]>([]);
  const [loadedCollection, setLoadedCollection] =
    useState<StickerCollection | null>(null);
  const loading = loadedCollection !== collection;
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createProgress, setCreateProgress] = useState(0);
  const [createStage, setCreateStage] = useState<string | null>(null);
  const [pendingSource, setPendingSource] = useState<{
    mediaId: string;
    name: string;
  } | null>(null);
  const [stickerName, setStickerName] = useState("");
  const [sendingStickerId, setSendingStickerId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const operationIdsRef = useRef(new Map<string, string>());

  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const pageCache = useRef(
    new Map<
      StickerCollection,
      { items: StickerItem[]; nextCursor: string | null }
    >()
  );
  useEffect(() => {
    const refresh = () => {
      pageCache.current.clear();
      setLoadedCollection(null);
    };
    window.addEventListener("sticker-library-updated", refresh);
    return () => window.removeEventListener("sticker-library-updated", refresh);
  }, []);

  useEffect(() => {
    if (loadedCollection === collection) {
      return;
    }
    const cached = pageCache.current.get(collection);
    if (cached) {
      setItems(cached.items);
      setNextCursor(cached.nextCursor);
      setLoadedCollection(collection);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(
          `/api/stickers?collection=${collection}&limit=40`,
          { cache: "no-store", signal: controller.signal }
        );
        if (!response.ok) {
          throw new Error("Your stickers could not be loaded");
        }
        const body: unknown = await response.json();
        const result = z
          .object({
            items: z.array(stickerItemSchema),
            nextCursor: z.string().nullable(),
          })
          .safeParse(body);
        if (!result.success) {
          throw new Error("Your stickers could not be loaded");
        }
        pageCache.current.set(collection, result.data);
        setItems(result.data.items);
        setNextCursor(result.data.nextCursor);
      } catch (error) {
        if (!controller.signal.aborted) {
          toast({
            description:
              error instanceof Error ? error.message : "Please try again.",
            title: "Stickers unavailable",
            variant: "destructive",
          });
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadedCollection(collection);
        }
      }
    })();
    return () => controller.abort();
  }, [collection, loadedCollection]);

  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!active || showGifs || loading || !nextCursor || !root || !sentinel) {
      return;
    }
    const controller = new AbortController();
    let requested = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (requested || !entries.some((entry) => entry.isIntersecting)) {
          return;
        }
        requested = true;
        setLoadingMore(true);
        void (async () => {
          try {
            const response = await fetch(
              `/api/stickers?collection=${collection}&limit=40&cursor=${encodeURIComponent(nextCursor)}`,
              { cache: "no-store", signal: controller.signal }
            );
            if (!response.ok) {
              throw new Error("More stickers could not be loaded");
            }
            const page = z
              .object({
                items: z.array(stickerItemSchema),
                nextCursor: z.string().nullable(),
              })
              .parse(await response.json());
            if (controller.signal.aborted) {
              return;
            }
            setItems((current) => {
              const ids = new Set(current.map((item) => item.id));
              const merged = [
                ...current,
                ...page.items.filter((item) => !ids.has(item.id)),
              ];
              pageCache.current.set(collection, {
                items: merged,
                nextCursor: page.nextCursor,
              });
              return merged;
            });
            setNextCursor(
              page.nextCursor === nextCursor ? null : page.nextCursor
            );
          } catch (error) {
            if (!controller.signal.aborted) {
              toast({
                description:
                  error instanceof Error ? error.message : "Please try again.",
                title: "More stickers unavailable",
                variant: "destructive",
              });
            }
          } finally {
            if (!controller.signal.aborted) {
              setLoadingMore(false);
            }
          }
        })();
      },
      { root, rootMargin: "0px 0px 240px 0px" }
    );
    observer.observe(sentinel);
    return () => {
      controller.abort();
      observer.disconnect();
    };
  }, [active, collection, loading, nextCursor, showGifs]);

  useEffect(() => {
    if (!loading) {
      pageCache.current.set(collection, { items, nextCursor });
    }
  }, [collection, items, loading, nextCursor]);

  const handleCreateFile = async (file: File | undefined) => {
    if (!file || creating) {
      return;
    }
    if (!isStickerSupportedMimeType(file.type)) {
      toast({
        description: "Choose a JPEG, PNG, WebP, or GIF image.",
        title: "Unsupported sticker file",
        variant: "destructive",
      });
      return;
    }
    if (file.size > maxStickerInputBytes(file.type)) {
      toast({
        description:
          file.type === "image/gif"
            ? "GIFs can be up to 10 MiB."
            : "Images can be up to 5 MiB.",
        title: "Sticker file is too large",
        variant: "destructive",
      });
      return;
    }
    setCreating(true);
    setCreateProgress(0);
    setCreateStage("Uploading");
    try {
      const upload = await uploadMediaFile(file, {
        onProgress: setCreateProgress,
        onStage: (stage) => setCreateStage(stage),
        purpose: "sticker",
        waitForProcessing: true,
      });
      if (upload.status !== "READY") {
        throw new Error("Sticker processing did not finish");
      }
      setPendingSource({
        mediaId: upload.mediaId,
        name: file.name.replace(/\.[^.]+$/u, "").slice(0, 64),
      });
      setStickerName(file.name.replace(/\.[^.]+$/u, "").slice(0, 64));
      setCreateStage("Ready to save");
    } catch (error) {
      toast({
        description:
          error instanceof Error
            ? error.message
            : "Please try a different file.",
        title: "Sticker creation failed",
        variant: "destructive",
      });
      setCreateStage(null);
    } finally {
      setCreating(false);
      setCreateProgress(0);
    }
  };

  const saveSticker = async () => {
    if (!pendingSource || creating) {
      return;
    }
    setCreating(true);
    setCreateStage("Saving to My stickers");
    try {
      const item = await saveSource(pendingSource.mediaId, stickerName);
      setItems((current) => [
        item,
        ...current.filter((existing) => existing.id !== item.id),
      ]);
      pageCache.current.clear();
      setCollection("mine");
      setPendingSource(null);
      setStickerName("");
      setCreateStage(null);
    } catch (error) {
      toast({
        description:
          error instanceof Error ? error.message : "Please try again.",
        title: "Sticker wasn't saved",
        variant: "destructive",
      });
      setCreateStage(null);
    } finally {
      setCreating(false);
    }
  };

  const sendSticker = async (sticker: StickerItem) => {
    if (disabled || sendingStickerId) {
      return;
    }
    setSendingStickerId(sticker.id);
    const operationId =
      operationIdsRef.current.get(sticker.id) ?? crypto.randomUUID();
    operationIdsRef.current.set(sticker.id, operationId);
    try {
      if (onSelectSticker) {
        if (await onSelectSticker(sticker.id, operationId)) {
          operationIdsRef.current.delete(sticker.id);
        }
        return;
      }
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/sticker-deliveries`,
        {
          body: JSON.stringify({
            ...(incognitoSessionId ? { incognitoSessionId } : {}),
            operationId,
            stickerId: sticker.id,
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        }
      );
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(errorMessage(body, "Sticker could not be prepared"));
      }
      const parsed = deliverySchema.safeParse(body);
      if (!parsed.success) {
        throw new Error("Sticker could not be prepared");
      }
      const delivery = parsed.data;
      const payload: MessagePayload = {
        height: delivery.height,
        kind: delivery.kind,
        presentation: "sticker",
        replyToId: replyTarget?.id,
        replyToSenderId: replyTarget?.senderId,
        sticker: {
          animated: delivery.animated,
          mediaId: delivery.mediaId,
          version: 1,
        },
        type: "media",
        url: delivery.url,
        width: delivery.width,
      };
      if (await onSend(payload)) {
        pageCache.current.delete("recent");
        operationIdsRef.current.delete(sticker.id);
      }
    } catch (error) {
      toast({
        description:
          error instanceof Error ? error.message : "Please try again.",
        title: "Sticker wasn't sent",
        variant: "destructive",
      });
    } finally {
      setSendingStickerId(null);
    }
  };

  const sendGif = async (gif: KlipyGif) => {
    if (creating || disabled || sendingStickerId || !onSelectSticker) {
      return;
    }
    setCreating(true);
    setCreateStage("Preparing GIF…");
    try {
      const response = await fetch(gif.url);
      if (!response.ok) {
        throw new Error("Choose another GIF and try again.");
      }
      const blob = await response.blob();
      if (blob.size > maxStickerInputBytes("image/gif")) {
        throw new Error("GIFs can be up to 10 MiB.");
      }
      const name = (gif.slug || "GIF").slice(0, 64);
      const file = new File([blob], `${name}.gif`, { type: "image/gif" });
      const upload = await uploadMediaFile(file, {
        purpose: "sticker",
        waitForProcessing: true,
        onProgress: setCreateProgress,
      });
      if (upload.status !== "READY") {
        throw new Error("GIF processing did not finish");
      }
      const saved = await saveSource(upload.mediaId, name);
      pageCache.current.clear();
      if (collection === "mine") {
        setItems((current) => [
          saved,
          ...current.filter((item) => item.id !== saved.id),
        ]);
      }
      await sendSticker(saved);
    } catch (error) {
      toast({
        title: "Couldn't send GIF",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setCreating(false);
      setCreateProgress(0);
      setCreateStage(null);
    }
  };
  const addStickerTile = canCreate ? (
    <button
      aria-label="Add sticker"
      className="group/add hover:bg-muted/30 text-muted-foreground focus-visible:ring-primary flex aspect-square min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl p-1.5 transition-colors focus-visible:ring-2 disabled:opacity-50"
      disabled={disabled || creating}
      onClick={() => fileInputRef.current?.click()}
      type="button"
    >
      <Image
        alt=""
        aria-hidden
        className="min-h-0 w-full flex-1 object-contain opacity-80 transition-opacity group-hover/add:opacity-100"
        src={addStickerArtwork}
        width={96}
        height={96}
      />
      <span className="shrink-0 text-[11px] leading-none font-medium">
        Add sticker
      </span>
    </button>
  ) : null;

  let stickerStatus: ReactNode = null;
  if (loading) {
    stickerStatus = (
      <div
        aria-live="polite"
        className="text-muted-foreground flex flex-col items-center py-6 text-center text-xs"
      >
        <ZephLoader variant="media" className="mb-2 size-12" />
        <p>Loading stickers…</p>
      </div>
    );
  }
  if (!loading && items.length === 0) {
    stickerStatus = (
      <p className="text-muted-foreground mt-4 text-center text-xs">
        {collection === "mine"
          ? "Make your first sticker from an image or GIF."
          : "No stickers in this collection yet."}
      </p>
    );
  }
  const stickerContent =
    !canCreate && !loading && items.length === 0 ? (
      <div className="text-muted-foreground py-8 text-center text-sm">
        No stickers here yet
      </div>
    ) : (
      <div
        className="hide-native-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain"
        ref={scrollRef}
        aria-label="Sticker collection"
      >
        {loading ? null : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(6rem,1fr))]">
            {addStickerTile}
            {items.map((sticker) => (
              <div className="group relative min-w-0" key={sticker.id}>
                <button
                  aria-label={
                    sticker.name
                      ? `Send sticker ${sticker.name}`
                      : "Send sticker"
                  }
                  className="hover:bg-muted/60 focus-visible:ring-primary flex aspect-square w-full items-center justify-center rounded-xl p-2 transition-colors focus-visible:ring-2 disabled:opacity-50"
                  disabled={disabled || creating || sendingStickerId !== null}
                  onClick={() => sendSticker(sticker)}
                  type="button"
                >
                  <Image
                    alt=""
                    className="max-h-full max-w-full object-contain"
                    height={128}
                    loading="lazy"
                    decoding="async"
                    src={sticker.thumbnailUrl}
                    unoptimized
                    width={128}
                  />
                </button>
                {sticker.favorite ? (
                  <Star
                    aria-label="Favorite sticker"
                    className="text-primary fill-primary pointer-events-none absolute bottom-1 left-1 size-4"
                  />
                ) : null}

                {sendingStickerId === sticker.id ? (
                  <span className="text-muted-foreground bg-background/90 absolute inset-x-0 bottom-0 rounded-b-xl px-1 py-0.5 text-center text-[10px]">
                    Sending…
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        )}
        {stickerStatus}
        {!loading && nextCursor ? (
          <div
            ref={sentinelRef}
            className="text-muted-foreground h-6 text-center text-xs"
            aria-live="polite"
          >
            {loadingMore ? (
              <ZephLoader
                variant="media"
                label="Loading more stickers"
                className="size-5"
              />
            ) : null}
          </div>
        ) : null}
      </div>
    );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div
        className={cn(
          "flex shrink-0 flex-wrap items-center gap-2",
          showGifs ? "justify-between" : "justify-center"
        )}
      >
        <div
          className={cn(
            "segmented-3d flex w-full shrink-0 items-center gap-0.5 rounded-xl! p-1",
            showGifs ? "sm:w-auto" : "max-w-md"
          )}
        >
          {(["mine", "recent", "favorites", "gifs"] as const).map((value) => {
            if (value === "gifs" && !(onSelectSticker && canCreate)) {
              return null;
            }
            const selected = showGifs ? value === "gifs" : collection === value;
            return (
              <button
                type="button"
                key={value}
                aria-pressed={selected}
                className={cn(
                  "h-8 cursor-pointer rounded-lg px-2.5 text-xs whitespace-nowrap transition-all",
                  showGifs ? "flex-1 sm:flex-none sm:px-3" : "min-w-0 flex-1",
                  selected
                    ? "btn-3d-surface text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground font-medium"
                )}
                onClick={() => {
                  setShowGifs(value === "gifs");
                  if (value !== "gifs") {
                    setCollection(value);
                  }
                }}
              >
                {collectionLabels[value]}
              </button>
            );
          })}
          <input
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              handleCreateFile(file);
            }}
            ref={fileInputRef}
            type="file"
          />
        </div>
        {showGifs ? (
          <div className="relative w-full sm:w-60">
            <Search
              aria-hidden="true"
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2"
            />
            <Input
              aria-label="Search KLIPY"
              className={cn(
                "premium-input h-10 w-full rounded-xl pl-8 text-xs focus-visible:ring-0 focus-visible:outline-none",
                gifQuery ? "pr-8" : "pr-3"
              )}
              onChange={(event) => setGifQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                }
              }}
              placeholder="Search KLIPY"
              value={gifQuery}
            />
            {gifQuery ? (
              <button
                aria-label="Clear search"
                className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full transition-colors"
                onClick={() => setGifQuery("")}
                type="button"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {createStage || pendingSource ? (
        <div className="surface-3d flex flex-wrap items-center gap-2 rounded-xl p-3 text-sm">
          <span className="min-w-0 flex-1">
            {createStage ?? "Ready to save"}
          </span>
          {creating && createProgress > 0 ? (
            <span className="text-muted-foreground tabular-nums">
              {createProgress}%
            </span>
          ) : null}
          {pendingSource ? (
            <>
              <Input
                aria-label="Sticker name"
                className="h-9 w-40"
                maxLength={64}
                onChange={(event) => setStickerName(event.target.value)}
                placeholder="Sticker name"
                value={stickerName}
              />
              <Button
                type="button"
                disabled={creating}
                onClick={saveSticker}
                size="sm"
              >
                Save sticker
              </Button>
            </>
          ) : null}
        </div>
      ) : null}

      {showGifs ? (
        <div className="hide-native-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <KlipyGifPicker
            disabled={disabled || creating || !!pendingSource}
            onQueryChange={setGifQuery}
            onSelect={sendGif}
            query={gifQuery}
          />
        </div>
      ) : (
        stickerContent
      )}
      {incognitoSessionId && canCreate ? (
        <p className="text-muted-foreground text-xs">
          Sticker creation is unavailable in incognito chats.
        </p>
      ) : null}
    </div>
  );
}
