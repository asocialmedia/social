"use client";

import type { unavailablePostDetails } from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import { RefreshCw, X } from "lucide-react";
import { useState } from "react";

import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { MastodonIcon } from "@/components/protocols/mastodon-icon";
import { cn } from "@/lib/utils";

export function UnavailablePosts({
  notice,
  retrying,
  onRetry,
}: {
  notice: ReturnType<typeof unavailablePostDetails>;
  retrying: boolean;
  onRetry: () => void;
}) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!notice || dismissed === notice.message) {
    return null;
  }
  const { bluesky, mastodon } = notice;
  const singleGradient = bluesky
    ? "bg-linear-to-br! from-[#0872df] to-[#0751b9]"
    : "bg-linear-to-br! from-[#6051ea] to-[#5030b8]";
  return (
    <aside
      aria-label="Unavailable posts"
      className={cn(
        "mx-3 my-3 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl p-3.5 sm:px-4",
        bluesky ? "bluesky-3d-surface" : "mastodon-3d-surface",
        bluesky && mastodon
          ? "bg-linear-to-r! from-[#0967ce] to-[#593acb]"
          : singleGradient
      )}
    >
      <output className="grid min-w-0 flex-[1_1_14rem] gap-2 text-sm font-semibold">
        {bluesky && (
          <span className="flex items-center gap-3">
            <span className="surface-3d-on-brand grid size-9 shrink-0 place-items-center rounded-xl">
              <BlueskyIcon tooltip={false} className="size-5 text-white" />
            </span>
            {bluesky}
          </span>
        )}
        {mastodon && (
          <span className="flex items-center gap-3">
            <span className="surface-3d-on-brand grid size-9 shrink-0 place-items-center rounded-xl [&_svg]:size-5">
              <MastodonIcon reversed />
            </span>
            {mastodon}
          </span>
        )}
      </output>
      <div className="ml-auto flex items-center gap-2.5">
        <Button
          type="button"
          variant="on-brand"
          className={cn("h-10 px-4", !bluesky && "text-[#5030b8]")}
          disabled={retrying}
          onClick={onRetry}
        >
          <RefreshCw
            aria-hidden
            className={retrying ? "motion-safe:animate-spin" : undefined}
          />
          {retrying ? "Retrying…" : "Retry"}
        </Button>
        <button
          type="button"
          className="surface-3d-on-brand grid size-10 place-items-center rounded-full hover:brightness-110"
          aria-label="Dismiss"
          onClick={() => setDismissed(notice.message)}
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </aside>
  );
}
