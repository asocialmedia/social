"use client";

import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import {
  ArrowUpRight,
  Bookmark,
  ChevronUp,
  Eye,
  Hash,
  MessageCircle,
  Repeat2,
} from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { useInView } from "react-intersection-observer";

import ShareButton from "@/components/home/feedview/share-button";
import {
  embedImageProxyUrl,
  youtubeEmbedThumbnail,
} from "@/components/posts/embeds/embed-utils";
import { ORANGE_GRADIENT_CLASS } from "@/components/settings/settings-section-card";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { linkPreviewQueryOptions } from "@/lib/link-embeds/preview-query";
import { cn, formatNumber } from "@/lib/utils";
import { outlets, outletThemes, worldImageUrl } from "@/lib/world/stories";
import type { Outlet, WorldStory } from "@/lib/world/stories";
import { useComposerStore } from "@/store/composer-store";

import { useSaveStory } from "./bookmarks";
import { RssIndicator } from "./rss-indicator";

const ORANGE_BUTTON_CLASS = cn(
  "h-9 shrink-0 rounded-xl px-3.5 text-xs font-semibold",
  ORANGE_GRADIENT_CLASS,
  "hover:from-[#ffa629] hover:to-[#f56a14] active:translate-y-px"
);

export const logos: Record<Outlet, string> = {
  guardian: "guardian.ico",
  toi: "toi.ico",
  verge: "verge.ico",
  wired: "wired.ico",
  insider: "insider.ico",
  wsj: "wsj.png",
  ign: "ign.png",
  bbc: "bbc.png",
  atlantic: "atlantic.png",
  nasa: "nasa.png",
  eurogamer: "eurogamer.png",
  variety: "variety.png",
  science: "science.ico",
  anime: "anime.ico",
  lobsters: "lobsters.png",
  hackernews: "hackernews.svg",
  arstechnica: "arstechnica.png",
  mittech: "mittech.png",
  quanta: "quanta.png",
  dezeen: "dezeen.png",
  colossal: "colossal.png",
  pitchfork: "pitchfork.png",
  bandcamp: "bandcamp.png",
  lithub: "lithub.png",
  aeon: "aeon.png",
  atlasobscura: "atlasobscura.png",
  thehindu: "thehindu.png",
  npr: "npr.png",
  grist: "grist.png",
  petapixel: "petapixel.png",
  krebs: "krebs.png",
  bbcsport: "bbcsport.png",
};

function storyHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./iu, "");
  } catch {
    return "";
  }
}

export function OutletMark({
  source,
  small,
  medium,
}: {
  source: Outlet;
  small?: boolean;
  medium?: boolean;
}) {
  // The bundled toi.ico asset is empty transparent pixels, so draw a crisp
  // monogram instead of a blank white square.
  const mark =
    source === "toi" ? (
      <span
        className={cn(
          "font-black tracking-tighter text-[#dc2626]",
          small && "text-[7px]",
          medium && "text-[9px]",
          !small && !medium && "text-[11px]"
        )}
      >
        TOI
      </span>
    ) : (
      <Image
        alt=""
        unoptimized
        width={32}
        height={32}
        className="size-full rounded-[4px] object-contain"
        src={`/world/${logos[source]}`}
      />
    );
  return (
    <span
      aria-hidden
      className={cn(
        "chip-3d flex shrink-0 items-center justify-center overflow-hidden bg-white/95",
        small && "size-4 rounded-md! p-px",
        medium && "size-7 rounded-lg! p-1",
        !small && !medium && "size-10 rounded-full! p-1.5"
      )}
    >
      {mark}
    </span>
  );
}

function PhotoLayer({
  url,
  onError,
}: {
  url: string;
  onError: (url: string) => void;
}) {
  const [ready, setReady] = useState(false);
  return (
    <>
      {!ready && (
        <span className="bg-foreground/5 absolute inset-0 motion-safe:animate-pulse" />
      )}
      {/* oxlint-disable-next-line next/no-img-element -- The preview proxy already serves the image. */}
      <img
        alt=""
        className={cn(
          "absolute inset-0 size-full object-cover transition-opacity duration-300 motion-reduce:transition-none",
          ready ? "opacity-100" : "opacity-0"
        )}
        loading="lazy"
        decoding="async"
        onLoad={(event) => {
          const element = event.currentTarget;
          void element
            .decode()
            .catch(() => null)
            .then(() => setReady(true));
        }}
        onError={() => onError(url)}
        referrerPolicy="no-referrer"
        src={embedImageProxyUrl(url)}
      />
    </>
  );
}

function StoryBody({
  story,
  pending,
  onImageError,
  onVisit,
}: {
  story: WorldStory;
  pending: boolean;
  onImageError: (url: string) => void;
  onVisit?: (event: React.MouseEvent) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { summary, title, image, tags } = story;
  const visibleTags = tags.slice(0, 3);

  return (
    <div className="space-y-2.5">
      <h2 className="text-foreground text-[1.05rem] leading-snug font-bold tracking-tight text-balance sm:text-[1.125rem]">
        <a
          className="transition-opacity hover:opacity-80"
          onClick={onVisit}
          onAuxClick={onVisit}
          href={story.url}
          rel="noopener noreferrer"
          target="_blank"
        >
          {title}
        </a>
      </h2>

      {summary ? (
        <p className="text-muted-foreground text-[15px] leading-relaxed">
          {expanded || summary.length <= 280
            ? summary
            : `${summary.slice(0, 260).replace(/\s+\S*$/u, "")}…`}
          {summary.length > 280 && (
            <button
              type="button"
              className="text-foreground ml-1.5 cursor-pointer text-sm font-semibold"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Show less" : "Show more"}
            </button>
          )}
        </p>
      ) : null}

      <div
        className={cn(
          "grid w-full min-w-0 transition-[grid-template-rows] duration-300 motion-reduce:transition-none",
          image || pending ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <a
            href={image ? story.url : undefined}
            aria-label={title}
            target="_blank"
            rel="noopener noreferrer"
            aria-hidden={!image}
            tabIndex={image ? 0 : -1}
            onClick={onVisit}
            onAuxClick={onVisit}
            className="embed-panel-3d bg-muted relative block aspect-video w-full overflow-hidden rounded-xl!"
          >
            {pending && (
              <span className="bg-foreground/5 absolute inset-0 motion-safe:animate-pulse" />
            )}
            {image && (
              <PhotoLayer key={image} url={image} onError={onImageError} />
            )}
          </a>
        </div>
      </div>

      {visibleTags.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleTags.map((tag) => (
            <span className="meta-chip meta-chip-tag" key={tag}>
              <Hash aria-hidden="true" className="meta-chip-accent size-3.5" />
              <span className="truncate">{tag}</span>
            </span>
          ))}
        </div>
      ) : null}

      {story.alsoCoveredBy?.length ? (
        <div className="chip-3d-raised text-muted-foreground inline-flex w-fit items-center gap-2 rounded-full px-2.5 py-1 text-[11px] font-medium">
          <span className="flex -space-x-1.5">
            {story.alsoCoveredBy.slice(0, 3).map((outlet) => (
              <OutletMark key={outlet} small source={outlet} />
            ))}
          </span>
          <span>
            Also covered by{" "}
            {story.alsoCoveredBy
              .slice(0, 2)
              .map((outlet) => outlets[outlet])
              .join(", ")}
            {story.alsoCoveredBy.length > 2
              ? ` +${story.alsoCoveredBy.length - 2}`
              : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function WorldCard({
  story,
  saved,
  joined = false,
  onOpen,
}: {
  joined?: boolean;
  onOpen?: (story: WorldStory) => void;
  story: WorldStory;
  saved?: boolean;
}) {
  const { source, title, url, published, media, discussion, author } = story;
  const { isLoggedIn, goToLogin } = useRequireAuth();
  const save = useSaveStory(story, Boolean(saved));
  const shareStory = useComposerStore((state) => state.shareStory);
  const name = outlets[source];
  const { accent } = outletThemes[source];
  const { ref, inView } = useInView({
    rootMargin: "1000px",
    triggerOnce: true,
  });
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const preferPreview = source === "bbc" || source === "atlantic";
  const imageMissing = story.imageStatus === "missing";
  const imageReady = story.imageStatus === "ready";
  const needsImageProbe = !imageMissing && (preferPreview || !story.image);
  const preview = useQuery({
    ...linkPreviewQueryOptions(url),
    enabled:
      inView &&
      (needsImageProbe ||
        story.summary.length < 100 ||
        (!imageMissing && failedImages.length > 0)),
  });
  const alternative =
    preview.data?.imageUrl ?? youtubeEmbedThumbnail(preview.data?.videoId);
  const guarded = worldImageUrl(story.key);
  const image =
    !imageMissing &&
    (imageReady || story.image || alternative) &&
    !failedImages.includes(guarded)
      ? guarded
      : undefined;
  // Only reserve a skeleton when RSS or the thumbnail cache confirms an image
  // exists; text-only posts stay compact until a real preview image arrives.
  const pending =
    !image &&
    !imageMissing &&
    !failedImages.includes(guarded) &&
    (imageReady || (Boolean(story.image) && preview.isPending));
  const description = preview.data?.description
    ?.replaceAll("&#x27;", "'")
    .replaceAll(" // ", ". ");
  const summary =
    description && description.length > story.summary.length
      ? description
      : story.summary;

  function visit(event: React.MouseEvent) {
    if (event.button === 0 || event.button === 1) {
      onOpen?.(story);
    }
  }

  const host = storyHost(url);
  const hasDiscussion =
    Boolean(discussion) && (source === "lobsters" || source === "hackernews");

  const Surface = joined ? "article" : Card;
  return (
    <Surface
      className={cn(
        "relative flex min-w-0 flex-col gap-3 px-4 py-4 wrap-anywhere",
        joined
          ? "bg-[hsl(var(--background-alt))] transition-colors duration-150 hover:bg-[hsl(var(--muted))]"
          : "rounded-2xl! sm:p-5"
      )}
      data-source={source}
      ref={ref}
    >
      {/* Absolute left accent rail matches HN & community posts on the main
          feed without shifting avatar alignment down the column. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-[3px]"
        style={{ backgroundColor: accent }}
      />

      <header className="flex items-center gap-3">
        <OutletMark source={source} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-foreground truncate text-sm font-bold">
              {name}
            </span>
            <RssIndicator href={`/world?source=${source}`} publisher={name} />
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-xs">
            {host ? <span className="truncate">{host}</span> : null}
            {author && author.length <= 36 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{author}</span>
              </>
            ) : null}
            {published ? (
              <>
                <span aria-hidden="true">·</span>
                <time dateTime={new Date(published).toISOString()}>
                  {formatDistanceToNowStrict(published, { addSuffix: true })}
                </time>
              </>
            ) : null}
          </div>
        </div>
        <button
          aria-label={saved ? "Remove bookmark" : "Save story"}
          aria-pressed={Boolean(saved)}
          className="icon-btn-3d flex size-8 shrink-0 cursor-pointer items-center justify-center disabled:opacity-50"
          disabled={saved === undefined || save.isPending}
          onClick={() => (isLoggedIn ? save.mutate() : goToLogin())}
          type="button"
        >
          <Bookmark
            className={cn("size-4", saved && "fill-amber-400 text-amber-500")}
          />
        </button>
      </header>

      <div className="min-w-0 pl-[52px]">
        <StoryBody
          story={{ ...story, image, summary }}
          onVisit={visit}
          pending={pending}
          onImageError={(failed) =>
            setFailedImages((previous) => [...previous, failed])
          }
        />

        {media && (
          <a
            className="text-primary mt-2.5 inline-flex items-center gap-1 text-xs font-semibold"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={visit}
          >
            Open {media.kind} at {name}
            <ArrowUpRight className="size-3.5" />
          </a>
        )}

        <footer className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {story.points === undefined ? null : (
              <span className="chip-3d-raised text-foreground inline-flex h-9 items-center gap-1 rounded-xl px-3 text-xs font-semibold tabular-nums">
                <ChevronUp
                  aria-hidden="true"
                  className="size-3.5 text-orange-500"
                />
                {formatNumber(story.points)} pts
              </span>
            )}
            {hasDiscussion ? (
              <Button
                asChild
                className="h-9 rounded-xl px-3.5 text-xs font-semibold"
                size="sm"
                variant="surface"
              >
                <a href={discussion} rel="noopener noreferrer" target="_blank">
                  <MessageCircle aria-hidden="true" className="size-3.5" />
                  {story.comments === undefined
                    ? "Discussion"
                    : `${story.comments} ${story.comments === 1 ? "comment" : "comments"}`}
                </a>
              </Button>
            ) : (
              <Button asChild className={ORANGE_BUTTON_CLASS} size="sm">
                <a
                  onClick={visit}
                  onAuxClick={visit}
                  href={url}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Read article
                  <ArrowUpRight aria-hidden="true" className="size-3.5" />
                </a>
              </Button>
            )}
            {story.viewCount === undefined ? null : (
              <span
                title="Publisher views"
                className="text-muted-foreground inline-flex items-center gap-1 px-1 text-xs tabular-nums"
              >
                <Eye className="size-3.5" />
                {formatNumber(story.viewCount)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              aria-label="Post to feed"
              className={ORANGE_BUTTON_CLASS}
              size="sm"
              type="button"
              onClick={() => (isLoggedIn ? shareStory(story) : goToLogin())}
            >
              <Repeat2 aria-hidden="true" className="size-3.5" />
              Post to feed
            </Button>
            <ShareButton
              className="icon-btn-3d hover:text-foreground size-9 sm:size-9"
              description={
                summary ? `${title} — ${summary.slice(0, 200)}` : title
              }
              dialogTitle={`Share from ${name}`}
              externalPost
              shareUrl={url}
              thumbnail={image ? embedImageProxyUrl(image) : undefined}
              title={`${title} — ${name}`}
            />
          </div>
        </footer>
      </div>
    </Surface>
  );
}
