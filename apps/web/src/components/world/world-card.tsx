"use client";

import { Card } from "@asm/ui/shadui/card";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNowStrict } from "date-fns";
import {
  ArrowUpRight,
  Atom,
  Bookmark,
  ChevronUp,
  Eye,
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
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { linkPreviewQueryOptions } from "@/lib/link-embeds/preview-query";
import { cn, formatNumber } from "@/lib/utils";
import { outlets } from "@/lib/world/stories";
import type { Outlet, WorldStory } from "@/lib/world/stories";
import { useComposerStore } from "@/store/composer-store";

import { useSaveStory } from "./bookmarks";

const brands = {
  guardian: { name: "", headline: "text-lg leading-snug" },
  toi: { name: "uppercase", headline: "text-[1.45rem] leading-tight" },
  verge: {
    name: "font-black tracking-tighter",
    headline: "text-2xl leading-tight tracking-tight font-black",
  },
  wired: { name: "tracking-widest", headline: "text-xl leading-tight " },
  insider: {
    name: "tracking-tight",
    headline: "text-[1.35rem] leading-tight border-l-2 border-cyan-600 pl-3",
  },
  wsj: { name: "", headline: "text-2xl leading-tight" },
  ign: { name: "font-black", headline: "text-xl font-black leading-tight" },
  atlantic: {
    name: "text-lg italic",
    headline: "text-[1.75rem] leading-[1.1]",
  },
  bbc: {
    name: "tracking-tight",
    headline: "border-l-[3px] border-red-600 pl-3 text-xl leading-tight",
  },
  nasa: {
    name: "tracking-[.2em]",
    headline: "text-2xl leading-tight",
  },
  anime: {
    name: "tracking-tight",
    headline: "text-2xl leading-tight font-black italic",
  },
  eurogamer: {
    name: "italic",
    headline: "text-xl leading-tight font-black",
  },
  variety: {
    name: "text-lg italic",
    headline: "text-[1.45rem] leading-tight",
  },
  science: {
    name: "tracking-tight",
    headline: "text-[1.35rem] leading-tight",
  },
  lobsters: {
    name: "",
    headline: "text-lg leading-snug",
  },
  hackernews: {
    name: "tracking-tight",
    headline: "text-lg leading-snug",
  },
};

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
};

export function OutletMark({
  source,
  small,
}: {
  source: Outlet;
  small?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "chip-3d flex shrink-0 items-center justify-center overflow-hidden",
        small ? "size-4 rounded-md!" : "size-8 rounded-lg!"
      )}
    >
      <Image
        alt=""
        unoptimized
        width={32}
        height={32}
        className="size-full object-contain"
        src={`/world/${logos[source]}`}
      />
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
    // oxlint-disable-next-line next/no-img-element -- The preview proxy already serves the image.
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
  );
}

function StoryBody({
  story,
  pending,
  baseImage,
  onImageError,
  onVisit,
}: {
  story: WorldStory;
  pending: boolean;
  baseImage?: string;
  onImageError: (url: string) => void;
  onVisit?: (event: React.MouseEvent) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { source, summary, title, image, tags, author } = story;
  const heading = (
    <h2
      className={cn(
        "font-bold tracking-tight text-balance",
        brands[source].headline
      )}
    >
      <a
        onClick={onVisit}
        onAuxClick={onVisit}
        href={story.url}
        rel="noopener noreferrer"
        target="_blank"
      >
        {title}
      </a>
    </h2>
  );
  const photo = (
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
          className={cn(
            "bg-muted relative block w-full overflow-hidden",
            source === "atlantic" ? "rounded-sm" : "rounded-xl",
            "aspect-video",
            source === "nasa" && "aspect-[4/3]",
            source === "guardian" && "aspect-[5/4]",
            source === "variety" && "aspect-[2.35]"
          )}
        >
          {pending && (
            <span className="bg-foreground/5 absolute inset-0 motion-safe:animate-pulse" />
          )}
          {baseImage && baseImage !== image && (
            <PhotoLayer
              key={baseImage}
              url={baseImage}
              onError={onImageError}
            />
          )}
          {image && (
            <PhotoLayer key={image} url={image} onError={onImageError} />
          )}
        </a>
      </div>
    </div>
  );
  const excerpt = summary && (
    <p className="text-muted-foreground text-[15px] leading-relaxed">
      {expanded || summary.length <= 440
        ? summary
        : `${summary.slice(0, 420).replace(/\s+\S*$/, "")}…`}
      {summary.length > 440 && (
        <button
          type="button"
          className="text-foreground ml-1 text-sm font-semibold"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </p>
  );
  const byline = author && (
    <span className="text-muted-foreground text-xs font-medium">
      By {author}
    </span>
  );
  const labels = tags.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {tags.slice(0, 3).map((tag) => (
        <span
          className="chip-3d rounded-md! px-2 py-1 text-[11px] font-semibold"
          key={tag}
        >
          {tag}
        </span>
      ))}
    </div>
  );
  switch (source) {
    case "guardian": {
      return (
        <div className="grid gap-2">
          <div className="flex items-center gap-3 sm:gap-4">
            <div className="grid min-w-0 flex-1 gap-1.5">
              {heading}
              {byline}
            </div>
            {(image || pending) && (
              <div className="w-24 shrink-0 sm:w-28">{photo}</div>
            )}
          </div>
          {excerpt}
          {labels}
        </div>
      );
    }
    case "toi":
    case "wired":
    case "insider":
    case "wsj":
    case "ign":
    case "verge": {
      const lead = source === "ign" || source === "verge";
      return (
        <div className="grid gap-3">
          {lead && photo}
          {heading}
          {byline}
          {excerpt}
          {!lead && photo}
          {labels}
        </div>
      );
    }
    case "bbc": {
      return (
        <div className="grid gap-3">
          <div className="grid flex-1 gap-2">
            {heading}
            {excerpt}
          </div>
          {photo}
        </div>
      );
    }
    case "atlantic": {
      return (
        <div className="grid gap-4 border-t border-current/15 pt-4">
          <div className="grid flex-1 gap-2">
            {heading}
            {excerpt}
            {byline}
          </div>
          {photo}
        </div>
      );
    }
    case "nasa": {
      return (
        <div className="grid gap-3">
          {photo}
          {labels}
          {heading}
          {excerpt}
        </div>
      );
    }
    case "science": {
      return (
        <div className="relative isolate grid gap-3 overflow-hidden rounded-xl bg-linear-to-br from-teal-500/15 to-transparent p-4">
          <Atom
            aria-hidden
            className="absolute -top-10 -right-9 -z-10 size-44 rotate-12 text-teal-500/15"
            strokeWidth={1}
          />
          {heading}
          {excerpt}
          {photo}
        </div>
      );
    }
    case "anime": {
      return (
        <div className="relative isolate grid gap-3 overflow-hidden rounded-xl bg-linear-to-br from-fuchsia-500/15 to-pink-500/5 p-4">
          <div className="absolute inset-y-0 right-0 -z-10 w-1/3 bg-[radial-gradient(circle,#ec489942_1.3px,transparent_1.5px)] mask-l-from-10% bg-size-[7px_7px]" />
          {photo}
          {labels}
          {heading}
          {excerpt}
        </div>
      );
    }
    case "eurogamer": {
      return (
        <div className="grid gap-3">
          {photo}
          {heading}
          {labels}
          {excerpt}
          {byline}
        </div>
      );
    }
    case "variety": {
      return (
        <div className="grid justify-items-center gap-3 text-center">
          <div className="h-px w-16 bg-amber-500" />
          {heading}
          {byline}
          {photo}
          {excerpt}
        </div>
      );
    }
    case "lobsters": {
      return (
        <div className="grid gap-3">
          {labels}
          {heading}
          {excerpt}
          {photo}
          <span className="text-muted-foreground text-xs">
            @{author} · {new URL(story.url).hostname}
          </span>
        </div>
      );
    }
    case "hackernews": {
      return (
        <div className="flex items-start gap-3">
          <div className="chip-3d flex shrink-0 flex-col items-center rounded-xl! px-3 py-1 font-bold tabular-nums">
            <ChevronUp className="size-5 text-orange-500" />
            {story.points}
          </div>
          <div className="grid gap-1.5">
            {heading}
            {excerpt}
            {photo}
            <span className="text-muted-foreground text-xs">
              {author} · {new URL(story.url).hostname}
            </span>
          </div>
        </div>
      );
    }
    default: {
      return null;
    }
  }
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
  const { source, title, url, published, media, discussion } = story;
  const { isLoggedIn, goToLogin } = useRequireAuth();
  const save = useSaveStory(story, Boolean(saved));
  const shareStory = useComposerStore((state) => state.shareStory);
  const name = outlets[source];
  const { ref, inView } = useInView({
    rootMargin: "1000px",
    triggerOnce: true,
  });
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const preferPreview = source === "bbc" || source === "atlantic";
  const preview = useQuery({
    ...linkPreviewQueryOptions(url),
    enabled:
      inView &&
      (preferPreview ||
        !story.image ||
        story.summary.length < 100 ||
        failedImages.length > 0),
  });
  const alternative =
    preview.data?.imageUrl ?? youtubeEmbedThumbnail(preview.data?.videoId);
  const candidates = preferPreview
    ? [alternative, story.image]
    : [story.image, alternative];
  const image = candidates.find((src): src is string =>
    Boolean(src && !failedImages.includes(src))
  );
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
  const Surface = joined ? "div" : Card;
  return (
    <Surface
      className={cn(
        "grid min-w-0 gap-3 p-4 wrap-anywhere",
        joined
          ? "bg-[hsl(var(--background-alt))] transition-colors duration-150 hover:bg-[hsl(var(--muted))]"
          : "rounded-2xl! sm:p-5"
      )}
      data-source={source}
      ref={ref}
    >
      <header className="flex items-center gap-2.5">
        <OutletMark source={source} />
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <span className={cn("text-sm font-bold", brands[source].name)}>
            {name}
          </span>
          {published ? (
            <time
              className="text-muted-foreground text-xs"
              dateTime={new Date(published).toISOString()}
            >
              {formatDistanceToNowStrict(published, { addSuffix: true })}
            </time>
          ) : null}
        </div>
        <button
          aria-label={saved ? "Remove bookmark" : "Save story"}
          aria-pressed={Boolean(saved)}
          className="icon-btn-3d flex size-8 shrink-0 items-center justify-center disabled:opacity-50"
          disabled={saved === undefined || save.isPending}
          onClick={() => (isLoggedIn ? save.mutate() : goToLogin())}
          type="button"
        >
          <Bookmark
            className={cn("size-4", saved && "fill-amber-400 text-amber-600")}
          />
        </button>
      </header>
      <div className="min-w-0">
        <StoryBody
          story={{ ...story, image, summary }}
          onVisit={visit}
          pending={preview.isPending && !image}
          baseImage={
            preferPreview && story.image && !failedImages.includes(story.image)
              ? story.image
              : undefined
          }
          onImageError={(failed) =>
            setFailedImages((previous) => [...previous, failed])
          }
        />
      </div>
      {media?.kind === "video" && (
        <video
          className="aspect-video w-full rounded-xl"
          controls
          preload="none"
          src={media.url}
        >
          <track kind="captions" />
        </video>
      )}
      {media?.kind === "audio" && (
        <audio className="w-full" controls preload="none" src={media.url}>
          <track kind="captions" />
        </audio>
      )}
      <footer className="flex flex-wrap items-center gap-2">
        {discussion && (source === "lobsters" || source === "hackernews") ? (
          <a
            className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-xs font-medium"
            href={discussion}
            rel="noopener noreferrer"
            target="_blank"
          >
            <MessageCircle className="size-4" />
            {story.comments === undefined
              ? "Discussion"
              : `${story.comments} ${story.comments === 1 ? "comment" : "comments"}`}
          </a>
        ) : (
          <a
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs font-semibold"
            onClick={visit}
            onAuxClick={visit}
            href={url}
            rel="noopener noreferrer"
            target="_blank"
          >
            Read article <ArrowUpRight className="size-4" />
          </a>
        )}
        {story.viewCount !== undefined && (
          <span
            title="Publisher views"
            className="text-muted-foreground inline-flex items-center gap-1 text-xs tabular-nums"
          >
            <Eye className="size-4" />
            {formatNumber(story.viewCount)}
          </span>
        )}
        <button
          aria-label="Post to feed"
          title="Post to feed"
          type="button"
          className="icon-btn-3d text-muted-foreground hover:text-foreground ml-auto inline-flex size-8 items-center justify-center active:translate-y-px"
          onClick={() =>
            isLoggedIn ? shareStory(`${title} — ${name}\n${url}`) : goToLogin()
          }
        >
          <Repeat2 className="size-4 sm:size-4.5" />
        </button>
        <ShareButton
          className="icon-btn-3d hover:text-foreground size-8 sm:size-8"
          description={summary ? `${title} — ${summary.slice(0, 200)}` : title}
          dialogTitle={`Share from ${name}`}
          externalPost
          shareUrl={url}
          thumbnail={image ? embedImageProxyUrl(image) : undefined}
          title={`${title} — ${name}`}
        />
      </footer>
    </Surface>
  );
}
