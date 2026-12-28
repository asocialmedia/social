"use client";
import type { ExternalPost } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";
import { useEffect, useState } from "react";
import { z } from "zod";

import { readProtocolResource } from "@/lib/protocols/read-resource";

export function MastodonWarning({ post }: { post: ExternalPost }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) {
      return;
    }
    const controller = new AbortController();
    async function reveal() {
      try {
        const params = new URLSearchParams({
          uri: post.id,
          revision: post.revision,
          kind: "reveal",
        });
        const body = await readProtocolResource(
          `/api/protocols/mastodon/interactions?${params}`,
          controller.signal
        );
        const value = z
          .object({ text: z.string().min(1).max(3000) })
          .parse(body);
        if (!controller.signal.aborted) {
          setText(value.text);
        }
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      }
    }
    void reveal();
    const timer = setTimeout(() => {
      setOpen(false);
      setText(null);
      setFailed(false);
    }, 60_000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, post.id, post.revision]);
  function toggle() {
    setText(null);
    setFailed(false);
    setOpen(!open);
  }
  const label = open ? "Hide content" : "Show content";
  const message = failed
    ? "This content is unavailable."
    : (text ?? "Loading…");

  return (
    <div className="mt-2">
      <Button
        variant="outline"
        size="sm"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
      >
        {label}
      </Button>
      {open ? (
        <output className="mt-2 block break-words whitespace-pre-wrap">
          {message}
        </output>
      ) : null}
    </div>
  );
}
