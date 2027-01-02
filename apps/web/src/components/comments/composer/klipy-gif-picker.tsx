"use client";

import { Input } from "@asm/ui/shadui/input";
import { Search, X, RefreshCw } from "lucide-react";
import Image from "next/image";
import type React from "react";
import { useEffect, useState } from "react";

import kyInstance from "@/lib/ky";

interface KlipyGif {
  id: number | string;
  preview: string;
  slug: string;
  title: string;
  url: string;
}

interface KlipyGifPickerProps {
  onClose?: () => void;
  disabled?: boolean;
  onQueryChange?: (query: string) => void;
  onSelect: (gif: KlipyGif) => void;
  query?: string;
}

// GIF picker for the eddie composer. Shows trending GIFs first; typing in the
// search box switches to KLIPY search. The app key stays server-side - this
// component only talks to our own /api/gifs proxy.
export default function KlipyGifPicker({
  disabled = false,
  onClose,
  onQueryChange,
  onSelect,
  query: controlledQuery,
}: KlipyGifPickerProps) {
  const [internalQuery, setInternalQuery] = useState("");
  const isControlled = controlledQuery !== undefined;
  const query = controlledQuery ?? internalQuery;
  const setQuery = (next: string) => {
    if (onQueryChange) {
      onQueryChange(next);
    }
    if (!isControlled) {
      setInternalQuery(next);
    }
  };
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    gifs?: KlipyGif[];
  } | null>(null);
  const trimmed = query.trim();
  const key = JSON.stringify([trimmed, revision]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        const path = trimmed
          ? `/api/gifs/search?q=${encodeURIComponent(trimmed)}`
          : "/api/gifs/trending";
        void kyInstance
          .get(path, { signal: controller.signal })
          .json<{ gifs: KlipyGif[] }>()
          .then((data) => {
            if (!controller.signal.aborted) {
              setResult({ key, gifs: data.gifs });
            }
            return data;
          })
          .catch(() => {
            if (!controller.signal.aborted) {
              setResult({ key });
            }
          });
      },
      trimmed ? 300 : 0
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, trimmed]);

  let gridContent: React.ReactNode;
  if (result?.key !== key) {
    gridContent = Array.from({ length: 8 }, (_, i) => (
      <div
        className="bg-muted/60 aspect-square w-full animate-pulse rounded-lg"
        key={`gif-skeleton-${i}`}
      />
    ));
  } else if (!result.gifs) {
    gridContent = (
      <button
        className="text-muted-foreground col-span-full flex items-center justify-center gap-2 py-8 text-sm"
        type="button"
        onClick={() => setRevision(revision + 1)}
      >
        <RefreshCw className="size-4" /> GIFs unavailable · Retry
      </button>
    );
  } else if (result.gifs.length === 0) {
    gridContent = (
      <p className="text-muted-foreground col-span-full w-full py-12 text-center text-sm">
        {trimmed ? "No matching GIFs" : "No trending GIFs available"}
      </p>
    );
  } else {
    gridContent = result.gifs.map((gif) => (
      <GifTile key={gif.id} disabled={disabled} gif={gif} onSelect={onSelect} />
    ));
  }

  return (
    <div className="flex w-full flex-col gap-2">
      {/* Search bar (hidden when hosted externally, e.g. StickerPicker header) */}
      {isControlled ? null : (
        <div className="flex items-center gap-2 p-1">
          <div className="relative min-w-0 flex-1">
            <Search className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4" />
            <Input
              aria-label="Search KLIPY"
              maxLength={100}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                }
              }}
              className="h-10 rounded-xl! px-9 text-base sm:text-sm"
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search GIFs"
              type="text"
              value={query}
            />
            {query ? (
              <button
                aria-label="Clear search"
                className="text-muted-foreground hover:text-foreground absolute top-1 right-1 grid size-8 place-items-center rounded-full"
                onClick={() => setQuery("")}
                type="button"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
          {onClose ? (
            <button
              aria-label="Close GIF picker"
              type="button"
              onClick={onClose}
              className="icon-btn-3d grid size-10 shrink-0 place-items-center rounded-full"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
      )}
      <div className="text-muted-foreground flex items-center justify-between px-1 text-xs">
        <span className="text-foreground font-medium">
          {trimmed ? "Results" : "Trending"}
        </span>
        <span>Powered by KLIPY</span>
      </div>
      <div
        key={key}
        className="hide-native-scrollbar grid max-h-[min(34dvh,16rem)] grid-cols-3 gap-1.5 overflow-y-auto overscroll-contain p-1 sm:grid-cols-4"
      >
        {gridContent}
      </div>
    </div>
  );
}

export type { KlipyGif };

function GifTile({
  gif,
  disabled,
  onSelect,
}: {
  gif: KlipyGif;
  disabled: boolean;
  onSelect: (gif: KlipyGif) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const failed = attempt > 1;
  return (
    <button
      type="button"
      aria-label={
        failed ? "Retry GIF preview" : `Select GIF: ${gif.title || "untitled"}`
      }
      className="bg-muted/60 focus-visible:ring-primary relative grid aspect-square w-full cursor-pointer place-items-center overflow-hidden rounded-xl transition-transform hover:scale-[1.02] focus-visible:ring-2"
      disabled={disabled}
      onClick={() => (failed ? setAttempt(0) : onSelect(gif))}
    >
      {failed ? (
        <RefreshCw className="text-muted-foreground size-5" />
      ) : (
        <Image
          key={attempt}
          alt={gif.title || "GIF"}
          className="object-cover"
          fill
          src={attempt === 0 ? gif.preview : gif.url}
          onError={() => setAttempt(attempt + 1)}
          unoptimized
        />
      )}
    </button>
  );
}
