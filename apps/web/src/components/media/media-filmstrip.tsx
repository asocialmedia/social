"use client";

import { AudioLines, FileText, ImageIcon, Play } from "lucide-react";
import { memo, useRef, useState } from "react";
import type { PointerEvent } from "react";

import type { Media } from "@/lib/types";
import { cn } from "@/lib/utils";
import { getMediaImageUrl, getMediaProxyUrl } from "@/lib/utils/image-url";

const STEP = 48;

function Thumbnail({ item }: { item: Media }) {
  const [failed, setFailed] = useState<string>();
  if (item.type === "AUDIO") {
    return <AudioLines className="size-5" />;
  }
  if (item.type === "DOCUMENT") {
    return <FileText className="size-5" />;
  }
  const video = item.type === "VIDEO";
  const url = video
    ? getMediaProxyUrl(item)
    : getMediaImageUrl(item, "thumb-webp.webp");
  const preview =
    url &&
    url !== failed &&
    !(video && item.id.startsWith("https://") && !item.thumbnailKey);
  return (
    <>
      {preview ? (
        // oxlint-disable-next-line next/no-img-element -- Pre-sized thumbnails can come from remote networks.
        <img
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
          decoding="async"
          loading="lazy"
          onError={() => setFailed(url)}
          src={url}
        />
      ) : null}
      {video ? (
        <Play className="relative size-4 fill-white drop-shadow-md" />
      ) : null}
      {!video && !preview ? <ImageIcon className="size-5" /> : null}
    </>
  );
}

export const MediaFilmstrip = memo(
  ({
    media,
    currentIndex,
    onSelect,
  }: {
    media: Media[];
    currentIndex: number;
    onSelect: (index: number) => void;
  }) => {
    const drag = useRef<{ pointer: number; x: number; index: number } | null>(
      null
    );
    const [preview, setPreview] = useState<number | null>(null);
    const position = preview ?? currentIndex;
    const pageAt = (event: PointerEvent<HTMLFieldSetElement>) => {
      const start = drag.current;
      if (!start || start.pointer !== event.pointerId) {
        return null;
      }
      const distance = event.clientX - start.x;
      if (
        Math.abs(distance) < 6 &&
        !event.currentTarget.hasPointerCapture(event.pointerId)
      ) {
        return null;
      }
      return Math.min(
        media.length - 1,
        Math.max(0, start.index - distance / STEP)
      );
    };
    const reset = () => {
      drag.current = null;
      setPreview(null);
    };

    return (
      <fieldset
        aria-label="Media thumbnails"
        className="pointer-events-auto relative mx-auto mb-2 block h-12 w-full max-w-130 min-w-0 cursor-grab touch-pan-y overflow-clip text-white select-none active:cursor-grabbing"
        onPointerDown={(event) => {
          if (event.button === 0 && event.isPrimary) {
            drag.current = {
              pointer: event.pointerId,
              x: event.clientX,
              index: currentIndex,
            };
          }
        }}
        onPointerMove={(event) => {
          const page = pageAt(event);
          if (page !== null) {
            event.currentTarget.setPointerCapture(event.pointerId);
            setPreview(page);
          }
        }}
        onPointerUp={(event) => {
          const page = pageAt(event);
          reset();
          if (page !== null) {
            onSelect(Math.round(page));
          }
        }}
        onPointerCancel={reset}
        onLostPointerCapture={(event) => {
          if (event.currentTarget === event.target) {
            reset();
          }
        }}
      >
        <div
          className={cn(
            "relative left-1/2 flex w-max",
            preview === null &&
              "motion-safe:transition-transform motion-safe:duration-150"
          )}
          style={{ transform: `translateX(${-(position + 0.5) * STEP}px)` }}
        >
          {media.map((item, index) => {
            const active = index === Math.round(position);
            return (
              <button
                key={item.id}
                type="button"
                aria-label={`Go to media ${index + 1} of ${media.length}`}
                title={item.altText || undefined}
                aria-current={index === currentIndex}
                tabIndex={index === currentIndex ? 0 : -1}
                onClick={() => onSelect(index)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
                    return;
                  }
                  event.preventDefault();
                  event.stopPropagation();
                  const next =
                    (index +
                      (event.key === "ArrowLeft" ? -1 : 1) +
                      media.length) %
                    media.length;
                  onSelect(next);
                  const buttons =
                    event.currentTarget.parentElement?.querySelectorAll(
                      "button"
                    );
                  buttons?.[next]?.focus({ preventScroll: true });
                }}
                className="group grid h-12 shrink-0 place-items-center rounded-xl outline-offset-[-2px] focus-visible:outline-orange-400"
                style={{ width: STEP }}
              >
                <span
                  className={cn(
                    "pointer-events-none relative grid size-11 place-items-center overflow-hidden rounded-[10px] bg-zinc-800 shadow-md after:absolute after:inset-0 after:rounded-[inherit] motion-safe:transition-opacity",
                    active
                      ? "after:border-[2.5px] after:border-white"
                      : "opacity-55 group-hover:opacity-100"
                  )}
                >
                  <Thumbnail item={item} />
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>
    );
  }
);

MediaFilmstrip.displayName = "MediaFilmstrip";
