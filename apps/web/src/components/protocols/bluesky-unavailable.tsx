"use client";

import { externalDetailPath, externalProvider } from "@asm/protocols/discovery";
import { RotateCw } from "lucide-react";
import Link from "next/link";

import { BlueskyIcon } from "./bluesky-icon";
import { MastodonIcon } from "./mastodon-icon";

export function BlueskyUnavailable({
  message,
  onRetry,
  retrying = false,
  uri,
}: {
  message?: string;
  onRetry?: () => void;
  retrying?: boolean;
  uri?: string;
}) {
  const mastodon = Boolean(uri && externalProvider(uri) === "mastodon");
  const provider = mastodon ? "Mastodon" : "Bluesky";
  let description =
    message ?? "The original may have been removed or made private.";
  if (retrying) {
    description = "Checking the original…";
  }
  return (
    <div
      data-card-interactive
      className={`${mastodon ? "mastodon-3d-surface" : "bluesky-3d-surface"} flex items-center gap-2.5 rounded-[13px] px-2.5 py-2 text-white`}
    >
      {mastodon ? (
        <span className="shrink-0 [&_svg]:size-6">
          <MastodonIcon reversed />
        </span>
      ) : (
        <BlueskyIcon tooltip={false} className="size-6 shrink-0 text-white" />
      )}
      <div className="min-w-0 flex-1" aria-live="polite">
        <p className="text-sm leading-tight font-semibold">
          {provider} post unavailable
        </p>
        <p className="mt-0.5 text-xs leading-snug text-white/95">
          {description}
        </p>
      </div>
      {onRetry ? (
        <button
          className="btn-3d-on-brand inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 px-2 text-xs disabled:opacity-75 sm:px-2.5"
          type="button"
          aria-label={`Retry loading ${provider} post`}
          aria-busy={retrying}
          disabled={retrying}
          onClick={(event) => {
            event.stopPropagation();
            onRetry();
          }}
        >
          <RotateCw
            className={retrying ? "size-4 motion-safe:animate-spin" : "size-4"}
          />
          <span className="hidden sm:inline">Retry</span>
        </button>
      ) : null}
      {!onRetry && uri ? (
        <Link
          className="btn-3d-on-brand shrink-0 px-2.5 py-2 text-xs"
          href={externalDetailPath(uri)}
        >
          Discussion
        </Link>
      ) : null}
    </div>
  );
}
