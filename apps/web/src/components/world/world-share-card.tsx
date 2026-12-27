"use client";

import { outlets, outletThemes } from "@asm/ui/lib/world-stories";
import type { Outlet, WorldStory } from "@asm/ui/lib/world-stories";
import { formatDistanceToNow } from "date-fns";
import {
  ArrowUpRight,
  ChevronUp,
  Link as LinkIcon,
  MessageCircle,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import { embedImageProxyUrl } from "@/components/posts/embeds/embed-utils";
import type { LinkEmbed } from "@/lib/link-embeds/shared";
import { cn, formatNumber } from "@/lib/utils";

import { OutletMark } from "./world-card";

function isOutlet(value: string | null | undefined): value is Outlet {
  return Boolean(value && Object.hasOwn(outlets, value));
}

function storyDomain(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./iu, "");
  } catch {
    return null;
  }
}

export function extractWorldEmbed(embeds: LinkEmbed[]): LinkEmbed | null {
  return embeds.find((embed) => isOutlet(embed.worldSource)) ?? null;
}

export function worldOutletFromEmbed(embed: LinkEmbed | null): Outlet | null {
  return embed && isOutlet(embed.worldSource) ? embed.worldSource : null;
}

function themeVars(source: Outlet): CSSProperties {
  const theme = outletThemes[source];
  return {
    "--world-accent": theme.accent,
    "--world-dark-bottom": theme.darkBottom,
    "--world-dark-top": theme.darkTop,
    "--world-ink-dark": theme.inkDark,
    "--world-ink-light": theme.inkLight,
    "--world-light-bottom": theme.lightBottom,
    "--world-light-top": theme.lightTop,
  } as CSSProperties;
}

export function WorldShareCard({
  embed,
  onRemove,
  story,
}: {
  embed?: LinkEmbed;
  onRemove?: () => void;
  story?: WorldStory;
}) {
  const source: Outlet | null =
    story?.source ?? worldOutletFromEmbed(embed ?? null);
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  if (!source) {
    return null;
  }

  const title = story?.title ?? embed?.title ?? "";
  const url = story?.url ?? embed?.url ?? "";
  const author = story?.author || embed?.worldAuthor || "";
  const published = story?.published ?? embed?.worldPublished ?? null;
  const points = story?.points ?? embed?.worldPoints ?? null;
  const comments = story?.comments ?? embed?.worldComments ?? null;
  const discussion = story?.discussion ?? embed?.worldDiscussion ?? null;
  const summary = story?.summary || embed?.description || "";
  const imageUrl = story?.image || embed?.imageUrl || null;
  const showImage = Boolean(imageUrl && failedImageUrl !== imageUrl);
  const name = outlets[source];
  const domain = storyDomain(url);
  const timeAgo = published
    ? formatDistanceToNow(published, { addSuffix: true })
    : null;
  const hasChips = Boolean(author) || points !== null || comments !== null;
  let trailing: ReactNode = null;
  if (onRemove) {
    trailing = (
      <button
        aria-label={`Remove ${name} story`}
        className="pill-3d-hover text-muted-foreground flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full"
        onClick={onRemove}
        type="button"
      >
        <X className="size-4" />
      </button>
    );
  } else if (timeAgo) {
    trailing = (
      <span className="text-muted-foreground/80 shrink-0 text-[11px] tabular-nums">
        {timeAgo}
      </span>
    );
  }

  const imageFrame =
    showImage && imageUrl ? (
      // oxlint-disable-next-line next/no-img-element -- embedImageProxyUrl routes every remote image through the preview proxy.
      <img
        alt={title}
        className="size-full object-cover transition-transform duration-300 hover:scale-[1.015] motion-reduce:transition-none"
        decoding="async"
        loading="lazy"
        onError={() => setFailedImageUrl(imageUrl)}
        referrerPolicy="no-referrer"
        src={embedImageProxyUrl(imageUrl)}
      />
    ) : null;

  let media: ReactNode = null;
  if (imageFrame) {
    const mediaStyle = {
      borderColor: "color-mix(in srgb, var(--world-accent) 26%, transparent)",
    };
    media = onRemove ? (
      <div
        className="embed-panel-3d bg-muted/60 relative aspect-video w-full overflow-hidden rounded-xl!"
        style={mediaStyle}
      >
        {imageFrame}
      </div>
    ) : (
      <a
        aria-label={title}
        className="embed-panel-3d bg-muted/60 relative block aspect-video w-full overflow-hidden rounded-xl!"
        href={url}
        onClick={(event) => event.stopPropagation()}
        rel="noopener noreferrer"
        style={mediaStyle}
        target="_blank"
      >
        {imageFrame}
      </a>
    );
  }

  return (
    <div
      className="world-story-solid overflow-hidden"
      data-card-interactive
      data-world-share={source}
      style={themeVars(source)}
    >
      <div className="flex flex-col gap-2.5 p-3 sm:p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <OutletMark small source={source} />
            <span className="world-story-ink truncate text-[10px] font-semibold tracking-wide uppercase">
              {name}
            </span>
          </div>
          {trailing}
        </div>

        {media}

        <div className="flex items-start justify-between gap-3">
          <a
            className="text-foreground line-clamp-2 min-w-0 flex-1 text-sm leading-snug font-semibold transition-opacity hover:opacity-85"
            href={url}
            onClick={(event) => event.stopPropagation()}
            rel="noopener noreferrer"
            target="_blank"
          >
            {title}
          </a>
          {domain ? (
            <span className="world-story-chip mt-0.5 max-w-[42%] shrink-0 font-normal">
              <LinkIcon className="size-3 shrink-0" />
              <span className="truncate">{domain}</span>
            </span>
          ) : null}
        </div>

        {summary ? (
          <p className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">
            {summary}
          </p>
        ) : null}

        {hasChips ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
            {author ? (
              <span className="world-story-chip">
                <User className="size-3 shrink-0" />
                <span className="max-w-28 truncate">{author}</span>
              </span>
            ) : null}
            {points === null ? null : (
              <span className="world-story-chip tabular-nums">
                <ChevronUp className="size-3 shrink-0" />
                {formatNumber(points)} pts
              </span>
            )}
            {comments === null ? null : (
              <a
                className="world-story-chip tabular-nums"
                href={discussion || url}
                onClick={(event) => event.stopPropagation()}
                rel="noopener noreferrer"
                target="_blank"
              >
                <MessageCircle className="size-3 shrink-0" />
                {comments} {comments === 1 ? "comment" : "comments"}
              </a>
            )}
          </div>
        ) : null}

        <div
          className={cn(
            "mt-0.5 flex items-center justify-between gap-2 border-t pt-1.5",
            "border-current/10"
          )}
          style={{
            borderTopColor:
              "color-mix(in srgb, var(--world-accent) 18%, transparent)",
          }}
        >
          <Link
            className="world-story-link"
            href={`/world?source=${source}`}
            onClick={(event) => event.stopPropagation()}
          >
            <span>Browse {name}</span>
            <span aria-hidden="true">→</span>
          </Link>

          <a
            className="world-story-link"
            href={url}
            onClick={(event) => event.stopPropagation()}
            rel="noopener noreferrer"
            target="_blank"
          >
            <ArrowUpRight className="size-3.5" />
            <span>View original</span>
          </a>
        </div>
      </div>
    </div>
  );
}
