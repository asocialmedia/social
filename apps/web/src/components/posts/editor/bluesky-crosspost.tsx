"use client";

import type { BlueskyPart } from "@asm/protocols/contracts";
import { Card } from "@asm/ui/shadui/card";
import { Switch } from "@asm/ui/shadui/switch";
import {
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Globe2,
  Paperclip,
} from "lucide-react";
import { useId, useState } from "react";

import { BlueskyIcon } from "@/components/protocols/bluesky-icon";

export function BlueskyCrosspost({
  thread,
  enabled,
  disabled,
  attachments,
  onChange,
}: {
  thread: BlueskyPart[];
  enabled: boolean;
  disabled: boolean;
  attachments: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const id = useId();
  return (
    <Card className="mt-3 flex min-w-0 flex-col gap-3 rounded-2xl! p-3">
      <div className="flex items-center gap-3">
        <span className="bluesky-3d-surface grid size-9 shrink-0 place-items-center rounded-xl">
          <BlueskyIcon tooltip={false} className="size-5 text-white" />
        </span>
        <div className="min-w-0 flex-1">
          <label
            htmlFor={id}
            className="block cursor-pointer text-sm font-semibold"
          >
            Also post to Bluesky
          </label>
          <p
            className="text-muted-foreground mt-0.5 flex items-center gap-1 text-xs"
            aria-live="polite"
          >
            {thread.length ? (
              <>
                <Globe2 className="size-3 shrink-0" />
                Public ·{" "}
                {thread.length === 1
                  ? "1 post"
                  : `${thread.length} posts in a thread`}
              </>
            ) : (
              "Shorten the text to fit 10 Bluesky posts."
            )}
          </p>
        </div>
        <Switch
          id={id}
          aria-label="Also post to Bluesky"
          checked={enabled}
          disabled={!thread.length || disabled}
          onCheckedChange={onChange}
        />
      </div>
      {enabled && thread.length ? <ThreadPreview thread={thread} /> : null}
      {attachments && enabled ? (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <Paperclip className="size-3.5 shrink-0" />
          Only the text goes to Bluesky. Attachments stay on ASM.
        </p>
      ) : null}
    </Card>
  );
}

function ThreadPreview({ thread }: { thread: BlueskyPart[] }) {
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(true);
  const index = Math.min(page, thread.length - 1);
  if (page !== index) {
    setPage(index);
  }
  const part = thread[index];
  if (!part) {
    return null;
  }
  return (
    <div className="well-3d flex min-w-0 flex-col gap-2.5 rounded-xl p-3">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 text-left"
      >
        <span className="flex-1 text-xs font-semibold" aria-live="polite">
          {thread.length > 1
            ? `Post ${index + 1} of ${thread.length}`
            : "Post preview"}
        </span>
        <span className="chip-3d text-muted-foreground rounded-full! px-2 py-1 text-xs tabular-nums">
          {part.characters}/300
        </span>
        {expanded ? (
          <ChevronUp className="size-4" />
        ) : (
          <ChevronDown className="size-4" />
        )}
      </button>
      {expanded ? (
        <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {part.text}
        </p>
      ) : null}
      {expanded && thread.length > 1 ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Previous Bluesky post"
            disabled={index === 0}
            className="icon-btn-3d grid size-8 shrink-0 place-items-center rounded-full disabled:opacity-40"
            onClick={() => setPage(index - 1)}
          >
            <ChevronLeft className="size-4" />
          </button>
          <div className="flex flex-1 items-center justify-center gap-1.5">
            {thread.map((_, i) => (
              <button
                type="button"
                key={i}
                aria-current={index === i ? "step" : undefined}
                aria-label={`Preview post ${i + 1}`}
                className="flex h-8 min-w-0 flex-1 items-center"
                onClick={() => setPage(i)}
              >
                <span
                  className={`h-1.5 w-full rounded-full ${index === i ? "segment-3d-bluesky" : "bg-muted-foreground/25"}`}
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="Next Bluesky post"
            disabled={index === thread.length - 1}
            className="icon-btn-3d grid size-8 shrink-0 place-items-center rounded-full disabled:opacity-40"
            onClick={() => setPage(index + 1)}
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
