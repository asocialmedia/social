"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  mastodonActionOptions,
  mastodonWriteResult,
} from "@asm/protocols/discovery";
import type {
  MastodonActionState,
  MastodonWrite,
} from "@asm/protocols/discovery";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@asm/ui/shadui/dialog";
import { Textarea } from "@asm/ui/shadui/textarea";
import Link from "next/link";
import { useState } from "react";

import { MastodonIcon } from "./mastodon-icon";

export function MastodonActions({
  post,
  close,
  onFavourite,
}: {
  post: ExternalPost;
  close: () => void;
  onFavourite: (liked: boolean) => void;
}) {
  const [state, setState] = useState<MastodonActionState>();
  const [busy, setBusy] = useState(false);
  const [connect, setConnect] = useState(false);
  const [error, setError] = useState(false);
  const [text, setText] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  async function submit(input: MastodonWrite) {
    setBusy(true);
    setError(false);
    try {
      const result = await fetch("/api/protocols/mastodon/write", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      if ([401, 403, 409].includes(result.status)) {
        setConnect(true);
        setBusy(false);
        return;
      }
      if (!result.ok) {
        setError(true);
        setBusy(false);
        return;
      }
      const next = mastodonWriteResult.parse(await result.json());
      setState((previous) => ({ ...previous, ...next }));
      if (next.favourited !== undefined) {
        onFavourite(next.favourited);
      }
      if (next.replied) {
        setText("");
        setRequestId(crypto.randomUUID());
      }
    } catch {
      setError(true);
    }
    setBusy(false);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          close();
        }
      }}
    >
      <DialogContent
        className="max-w-md"
        onClick={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MastodonIcon />
            Mastodon actions
          </DialogTitle>
          <DialogDescription>
            Interact with @{post.author.handle} using your linked Mastodon
            account. Replies are public.
          </DialogDescription>
        </DialogHeader>
        {connect ? (
          <Button variant="premium" asChild>
            <Link href="/settings?tab=account#settings-mastodon-connection">
              Connect Mastodon in settings
            </Link>
          </Button>
        ) : null}
        {!connect && !state ? (
          <Button
            variant="premium"
            disabled={busy}
            onClick={() => {
              void submit({ action: "inspect", uri: post.id });
            }}
          >
            {busy ? "Checking your account…" : "Load actions from my server"}
          </Button>
        ) : null}
        {!connect && state ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {mastodonActionOptions(post.id, post.author.id, state).map(
                ({ label, input }) => (
                  <Button
                    key={input.action}
                    size="sm"
                    variant="premium"
                    disabled={busy}
                    onClick={() => {
                      void submit(input);
                    }}
                  >
                    {label}
                  </Button>
                )
              )}
            </div>
            <Textarea
              aria-label="Public Mastodon reply"
              maxLength={500}
              value={text}
              disabled={busy}
              placeholder="Write a public reply…"
              onChange={(event) => {
                setText(event.target.value);
                setRequestId(crypto.randomUUID());
              }}
            />
            <div className="flex items-center justify-between">
              <output className="text-muted-foreground text-sm">
                {state.replied && !text ? "Reply posted" : `${text.length}/500`}
              </output>
              <Button
                variant="premium"
                disabled={busy || !text.trim()}
                onClick={() => {
                  void submit({
                    action: "reply",
                    uri: post.id,
                    requestId,
                    text,
                  });
                }}
              >
                Reply on Mastodon
              </Button>
            </div>
          </div>
        ) : null}
        {error ? (
          <p className="text-destructive text-sm" role="alert">
            Your server couldn’t complete this action. Try again shortly.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
