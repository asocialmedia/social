"use client";

import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import zephImage from "@assets/zeph.png";
import { useQuery } from "@tanstack/react-query";
import { Check, Clipboard, Search, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Image from "next/image";
import React, { useEffect, useMemo, useRef, useState } from "react";

import Spinner3D from "@/components/layouts/feedback/spinner-3d";
import { useToast } from "@/lib/gooey-toast";
import { cn } from "@/lib/utils";

export interface TranscriptCue {
  end: number;
  start: number;
  text: string;
}

export interface TranscriptProps {
  currentTime?: number;
  duration?: number;
  mediaId: string;
  onSeek: (seconds: number) => void;
  rawTranscript?: string | null;
}

function formatSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function wordsInText(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function splitCueIntoLines(
  cue: TranscriptCue,
  maxWordsPerLine = 8
): TranscriptCue[] {
  const text = cue.text.trim();
  if (!text) {
    return [];
  }

  // Split by sentence boundaries first
  const sentences = text
    .split(/(?<=[.?!])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const lines: string[] = [];
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length <= maxWordsPerLine) {
      lines.push(words.join(" "));
    } else {
      for (let i = 0; i < words.length; i += maxWordsPerLine) {
        lines.push(words.slice(i, i + maxWordsPerLine).join(" "));
      }
    }
  }

  if (lines.length <= 1) {
    return [cue];
  }

  const duration = Math.max(0.5, cue.end - cue.start);
  const totalWords = wordsInText(text);
  let currentStart = cue.start;

  return lines.map((lineText) => {
    const lineWords = wordsInText(lineText);
    const lineDuration = (lineWords / Math.max(1, totalWords)) * duration;
    const start = currentStart;
    const end = Math.min(cue.end, start + lineDuration);
    currentStart = end;
    return {
      end: Number(end.toFixed(3)),
      start: Number(start.toFixed(3)),
      text: lineText,
    };
  });
}

export function splitTranscriptIntoTimedLines(
  rawTranscript: string,
  totalDurationSec?: number | null,
  maxWordsPerLine = 7
): TranscriptCue[] {
  const text = rawTranscript.trim();
  if (!text) {
    return [];
  }

  const rawChunks = text
    .split(/(?<=[.?!])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const lines: string[] = [];
  for (const chunk of rawChunks) {
    const words = chunk.split(/\s+/).filter(Boolean);
    if (words.length <= maxWordsPerLine) {
      lines.push(words.join(" "));
    } else {
      for (let i = 0; i < words.length; i += maxWordsPerLine) {
        lines.push(words.slice(i, i + maxWordsPerLine).join(" "));
      }
    }
  }

  if (lines.length === 0) {
    const words = text.split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i += maxWordsPerLine) {
      lines.push(words.slice(i, i + maxWordsPerLine).join(" "));
    }
  }

  const totalWords = lines.reduce((acc, l) => acc + wordsInText(l), 0);
  const defaultDuration = Math.max(3, totalWords * 0.38);
  const duration =
    totalDurationSec && totalDurationSec > 0
      ? totalDurationSec
      : defaultDuration;

  let currentStart = 0;
  return lines.map((lineText, idx) => {
    const lineWords = wordsInText(lineText);
    const isLast = idx === lines.length - 1;
    const lineDuration = (lineWords / Math.max(1, totalWords)) * duration;
    const start = currentStart;
    const end = isLast ? duration : Math.min(duration, start + lineDuration);
    currentStart = end;
    return {
      end: Number(end.toFixed(3)),
      start: Number(start.toFixed(3)),
      text: lineText,
    };
  });
}

export function parseWebVttCues(vttText: string): TranscriptCue[] {
  const cues: TranscriptCue[] = [];
  const lines = vttText.split(/\r?\n/);
  let currentStart = 0;
  let currentEnd = 0;
  let hasActiveCue = false;
  let textBuffer: string[] = [];

  const timeRegex =
    /(?:(?<sH>\d{2}):)?(?<sM>\d{2}):(?<sS>\d{2})\.(?<sMs>\d{3})\s*-->\s*(?:(?<eH>\d{2}):)?(?<eM>\d{2}):(?<eS>\d{2})\.(?<eMs>\d{3})/;

  const flushCue = () => {
    if (hasActiveCue && textBuffer.length > 0) {
      const subCues = splitCueIntoLines({
        end: currentEnd,
        start: currentStart,
        text: textBuffer.join(" "),
      });
      cues.push(...subCues);
      textBuffer = [];
      hasActiveCue = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine ? rawLine.trim() : "";
    if (!line) {
      flushCue();
      continue;
    }

    const match = line.match(timeRegex);
    if (match) {
      flushCue();
      const groups = match.groups || {};
      const startH = Number(groups.sH || 0);
      const startM = Number(groups.sM || 0);
      const startS = Number(groups.sS || 0);
      const startMs = Number(groups.sMs || 0);
      currentStart = startH * 3600 + startM * 60 + startS + startMs / 1000;

      const endH = Number(groups.eH || 0);
      const endM = Number(groups.eM || 0);
      const endS = Number(groups.eS || 0);
      const endMs = Number(groups.eMs || 0);
      currentEnd = endH * 3600 + endM * 60 + endS + endMs / 1000;
      hasActiveCue = true;
    } else if (
      hasActiveCue &&
      !line.startsWith("WEBVTT") &&
      !/^\d+$/.test(line)
    ) {
      textBuffer.push(line);
    }
  }

  flushCue();

  return cues;
}

function canSeek(cue: TranscriptCue, duration: number) {
  return (
    Number.isFinite(cue.start) &&
    cue.start >= 0 &&
    (duration <= 0 || cue.start < duration)
  );
}

export function TranscriptContent({
  currentTime = 0,
  duration = 0,
  mediaId,
  onClose,
  onSeek,
  rawTranscript,
  sidebar = false,
}: TranscriptProps & { onClose?: () => void; sidebar?: boolean }) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const { data, isLoading } = useQuery({
    queryKey: ["video-transcript", mediaId],
    enabled: Boolean(mediaId),
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/media/${mediaId}?captions=1`, {
        signal,
      });
      if (!response.ok) {
        return [];
      }
      return parseWebVttCues(await response.text());
    },
  });
  const cues = useMemo(() => {
    if (data?.length) {
      return data;
    }
    if (!rawTranscript) {
      return [];
    }
    const parsed = parseWebVttCues(rawTranscript);
    if (parsed.length) {
      return parsed;
    }
    return duration > 0 && Number.isFinite(duration)
      ? splitTranscriptIntoTimedLines(rawTranscript, duration)
      : [];
  }, [data, duration, rawTranscript]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? cues.filter((cue) => cue.text.toLowerCase().includes(needle))
      : cues;
  }, [cues, query]);
  const hasText = cues.length > 0 || Boolean(rawTranscript?.trim());
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    const text = cues.length
      ? cues.map((cue) => cue.text).join(" ")
      : rawTranscript?.trim();
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast({ title: "Transcript copied to clipboard" });
    } catch {
      toast({ title: "Couldn’t copy transcript", variant: "destructive" });
    }
  };

  if (sidebar && !hasText && !isLoading) {
    return null;
  }
  return (
    <div
      className={cn(
        "text-foreground flex min-h-0 flex-col",
        sidebar
          ? "surface-3d rounded-2xl p-3"
          : "flex-1 px-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center gap-2.5 pb-3",
          !sidebar && "px-1"
        )}
      >
        <Image
          alt=""
          src={zephImage}
          className="size-8.5 shrink-0 object-contain"
        />
        <div className="min-w-0 flex-1">
          <h3 className="leading-tight font-semibold">Transcript</h3>
          {cues.some((cue) => canSeek(cue, duration)) ? (
            <p className="text-muted-foreground text-xs leading-tight">
              Select a time to jump to it
            </p>
          ) : null}
        </div>
        {hasText ? (
          <Button
            variant="surface"
            size="sm"
            type="button"
            aria-label="Copy transcript"
            className="h-9 min-w-21 gap-1.5 text-[13px]"
            onClick={copy}
          >
            {copied ? (
              <>
                <Check className="text-emerald-500" />
                Copied
              </>
            ) : (
              <>
                <Clipboard />
                Copy
              </>
            )}
          </Button>
        ) : null}
        {onClose ? (
          <Button
            variant="surface"
            size="icon"
            type="button"
            aria-label="Close transcript"
            onClick={onClose}
            className="shrink-0 [&_svg]:size-4.5"
          >
            <X />
          </Button>
        ) : null}
      </div>
      {cues.length ? (
        <div
          className={cn(
            "relative mb-2 flex shrink-0 items-center",
            !sidebar && "mx-1"
          )}
        >
          <Input
            ref={search}
            type="text"
            autoComplete="off"
            aria-label="Search transcript"
            placeholder="Search in transcript"
            className="peer h-10 rounded-xl px-9 text-base sm:text-sm"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Search className="text-muted-foreground pointer-events-none absolute left-3 size-4 peer-focus:text-orange-500" />
          {query ? (
            <button
              aria-label="Clear search"
              className="text-muted-foreground hover:text-foreground absolute right-1 grid size-8 place-items-center rounded-full"
              type="button"
              onClick={() => {
                setQuery("");
                search.current?.focus();
              }}
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
      ) : null}
      <div
        className={cn(
          "hide-native-scrollbar min-h-0 space-y-1 overflow-y-auto overscroll-contain",
          sidebar ? "max-h-52" : "flex-1"
        )}
      >
        {isLoading && !hasText ? (
          <div className="grid h-24 place-items-center">
            <Spinner3D className="size-7" label="Loading transcript" />
          </div>
        ) : null}
        {!isLoading && !hasText ? (
          <p className="text-muted-foreground py-8 text-center text-sm">
            No transcript available for this video
          </p>
        ) : null}
        {!cues.length && hasText ? (
          <p className="p-2 text-sm whitespace-pre-wrap">{rawTranscript}</p>
        ) : null}
        {cues.length && !visible.length ? (
          <output className="text-muted-foreground block py-5 text-center text-sm">
            No matching lines
          </output>
        ) : null}
        {visible.map((cue, index) => {
          const seekable = canSeek(cue, duration);
          const live =
            seekable &&
            currentTime >= cue.start &&
            currentTime <= Math.max(cue.end, cue.start + 1.5);
          return (
            <button
              key={`${cue.start}-${cue.end}-${index}`}
              type="button"
              aria-current={live ? "true" : undefined}
              disabled={!seekable}
              onClick={() => onSeek(cue.start)}
              className={cn(
                "flex w-full items-start rounded-xl border text-left transition-colors disabled:cursor-default",
                sidebar ? "gap-2 p-1.5 text-xs" : "gap-3 p-2.5 text-sm",
                live
                  ? "border-orange-500 bg-orange-500/15 font-medium"
                  : "enabled:hover:bg-muted border-transparent"
              )}
            >
              <span
                className={cn(
                  "inline-flex h-5.5 min-w-11 shrink-0 items-center justify-center rounded-lg px-1.5 text-xs font-medium tabular-nums",
                  live && "btn-3d",
                  !live && seekable && "chip-3d",
                  !live && "text-muted-foreground"
                )}
              >
                {seekable ? formatSeconds(cue.start) : "—"}
              </span>
              <span className="min-w-0 break-words">{cue.text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function VideoTranscriptDrawer({
  isOpen,
  onClose,
  ...props
}: TranscriptProps & { isOpen: boolean; onClose: () => void }) {
  const sheet = useRef<HTMLElement>(null);
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const viewport = window.visualViewport;
    const position = () => {
      const element = sheet.current;
      if (!element || !viewport) {
        return;
      }
      const bottom =
        element.offsetParent?.getBoundingClientRect().bottom ??
        window.innerHeight;
      element.style.bottom = `${Math.max(0, bottom - viewport.height - viewport.offsetTop)}px`;
      element.style.maxHeight = `${Math.min(window.innerHeight * 0.75, viewport.height - 12)}px`;
    };
    position();
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen ? (
        <motion.section
          ref={sheet}
          aria-label="Transcript"
          animate={{ opacity: 1, y: 0 }}
          className="panel-3d pointer-events-auto absolute inset-x-0 bottom-0 z-70 flex h-[min(75dvh,36rem)] max-h-full flex-col rounded-t-3xl"
          exit={{ opacity: 0, y: reducedMotion ? 0 : "100%" }}
          initial={{ opacity: 0, y: reducedMotion ? 0 : "100%" }}
          onClick={(event) => event.stopPropagation()}
          transition={{ damping: 28, stiffness: 280, type: "spring" }}
        >
          <div className="chip-3d mx-auto my-2.5 h-1.5 w-10 shrink-0 rounded-full" />
          <TranscriptContent key={props.mediaId} {...props} onClose={onClose} />
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
