"use client";

import { RotateCw } from "lucide-react";
import Link from "next/link";

import { BlueskyIcon } from "./bluesky-icon";

export function BlueskyUnavailable({
  onRetry,
  retrying = false,
  uri,
}: {
  onRetry?: () => void;
  retrying?: boolean;
  uri?: string;
}) {
  return (
    <div
      data-card-interactive
      className="bluesky-3d-surface relative isolate flex items-center gap-3 overflow-hidden rounded-2xl border border-white/90 p-3 text-white sm:gap-4 sm:p-4"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-[3px] rounded-[13px] border border-white/40"
      />
      <BlueskyIcon tooltip={false} className="size-8 text-white sm:size-10" />
      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="text-sm leading-tight font-semibold sm:text-base">
          Bluesky post unavailable
        </p>
        <p className="mt-1 text-xs leading-snug text-white/95 sm:text-sm">
          {onRetry
            ? "We couldn’t load the original post. Please try again."
            : "The original may have been removed or made private."}
        </p>
      </div>
      {onRetry ? (
        <button
          className="btn-3d-on-brand inline-flex h-9 shrink-0 items-center justify-center gap-1.5 px-2.5 text-xs disabled:opacity-75 sm:px-3"
          type="button"
          aria-label="Retry loading Bluesky post"
          aria-busy={retrying}
          disabled={retrying}
          onClick={onRetry}
        >
          <RotateCw
            className={retrying ? "size-4 motion-safe:animate-spin" : "size-4"}
          />
          <span className="hidden sm:inline">Retry</span>
        </button>
      ) : null}
      {!onRetry && uri ? (
        <Link
          className="btn-3d-on-brand shrink-0 px-3 py-2 text-xs"
          href={`/network/bluesky?uri=${encodeURIComponent(uri)}`}
        >
          Discussion
        </Link>
      ) : null}
    </div>
  );
}
