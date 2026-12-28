"use client";

import { ArrowUpRight } from "lucide-react";

import type { LinkEmbed } from "@/lib/link-embeds/shared";

import {
  EmbedSiteBadge,
  embedImageProxyUrl,
  useEmbedImageError,
} from "./embed-utils";

function embedHost(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./iu, "");
  } catch {
    return null;
  }
}

function SiteBadge({
  siteIconUrl,
  siteName,
  url,
}: {
  siteIconUrl?: string;
  siteName: string | null | undefined;
  url: string;
}) {
  if (siteIconUrl?.endsWith("/toi.ico")) {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center rounded-sm bg-white/95 text-[7px] font-black tracking-tighter text-[#dc2626]">
        TOI
      </span>
    );
  }
  if (siteIconUrl) {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-white/95 p-px">
        {/* oxlint-disable-next-line next/no-img-element -- local/same-origin publisher logo icon */}
        <img
          alt=""
          className="size-full rounded-[2px] object-contain"
          src={siteIconUrl}
        />
      </span>
    );
  }
  return <EmbedSiteBadge siteName={siteName} url={url} />;
}

// Generic link preview card: origin badge, prettified title, description
// snippet and a proxied image. Full-width 16:9 media sits on top in feed rows
// so editorial images read clearly without dead horizontal space. The whole
// card links out with nofollow ugc + noopener.

export function EmbedCard({
  embed,
  compact = false,
  largeMedia = false,
  siteIconUrl,
}: {
  embed: LinkEmbed;
  compact?: boolean;
  largeMedia?: boolean;
  siteIconUrl?: string;
}) {
  const image = useEmbedImageError(embed.imageUrl);
  const showImage = Boolean(embed.imageUrl && !image.failed);
  const host = embedHost(embed.url);
  const siteLabel = embed.siteName ?? host ?? "Link";
  const showHost = Boolean(
    host && host.toLowerCase() !== siteLabel.toLowerCase()
  );

  if (largeMedia && showImage && !compact) {
    return (
      <a
        className="embed-panel-3d group block overflow-hidden transition-colors duration-150 hover:bg-[hsl(var(--muted)/0.55)]"
        href={embed.url}
        onClick={(event) => event.stopPropagation()}
        rel="nofollow ugc noopener noreferrer"
        target="_blank"
      >
        <div className="bg-muted/60 border-border/50 relative aspect-video w-full overflow-hidden border-b">
          {/* oxlint-disable-next-line next/no-img-element -- dynamic third-party origin, optimizer rejects proxy paths */}
          <img
            alt={embed.title}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.015] motion-reduce:transition-none"
            decoding="async"
            loading="lazy"
            onError={image.handleError}
            referrerPolicy="no-referrer"
            src={embedImageProxyUrl(embed.imageUrl ?? "")}
          />
        </div>
        <div className="flex flex-col gap-1 p-3 sm:p-3.5">
          <div className="flex items-center gap-1.5">
            <SiteBadge
              siteIconUrl={siteIconUrl}
              siteName={embed.siteName}
              url={embed.url}
            />
            <span className="text-muted-foreground truncate text-xs font-medium">
              {siteLabel}
            </span>
            {showHost ? (
              <span className="text-muted-foreground/70 truncate text-xs">
                · {host}
              </span>
            ) : null}
            <ArrowUpRight className="text-muted-foreground/60 ml-auto size-3.5 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </div>
          <p className="text-foreground line-clamp-2 text-[15px] leading-snug font-semibold">
            {embed.title}
          </p>
          {embed.description ? (
            <p className="text-muted-foreground line-clamp-2 text-[13px] leading-relaxed">
              {embed.description}
            </p>
          ) : null}
        </div>
      </a>
    );
  }

  return (
    <a
      className={`embed-panel-3d group block overflow-hidden transition-colors duration-150 hover:bg-[hsl(var(--muted))] ${compact ? "h-28" : ""}`}
      href={embed.url}
      onClick={(event) => event.stopPropagation()}
      rel="nofollow ugc noopener noreferrer"
      target="_blank"
    >
      <div className="flex items-stretch gap-3 p-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <SiteBadge
              siteIconUrl={siteIconUrl}
              siteName={embed.siteName}
              url={embed.url}
            />
            <span className="text-muted-foreground truncate text-xs font-medium">
              {siteLabel}
            </span>
            {showHost ? (
              <span className="text-muted-foreground/70 truncate text-xs">
                · {host}
              </span>
            ) : null}
            <ArrowUpRight className="text-muted-foreground/60 ml-auto size-3.5 shrink-0 opacity-70 transition-opacity duration-150 group-hover:opacity-100" />
          </div>
          <p className="text-foreground mt-1 line-clamp-2 text-sm font-semibold">
            {embed.title}
          </p>
          {embed.description ? (
            <p
              className={`text-muted-foreground mt-0.5 text-xs ${compact ? "line-clamp-1" : "line-clamp-2"}`}
            >
              {embed.description}
            </p>
          ) : null}
        </div>
        {showImage ? (
          // oxlint-disable-next-line next/no-img-element -- dynamic third-party origin, optimizer rejects proxy paths
          <img
            alt=""
            className={`border-border/40 shrink-0 rounded-lg border object-cover ${compact ? "h-16 w-16" : "h-20 w-20 sm:h-24 sm:w-24"}`}
            loading="lazy"
            onError={image.handleError}
            referrerPolicy="no-referrer"
            src={embedImageProxyUrl(embed.imageUrl ?? "")}
          />
        ) : null}
      </div>
    </a>
  );
}
