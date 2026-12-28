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
import { Heart, Repeat2, UserPlus, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { MastodonIcon } from "./mastodon-icon";

const actionIcons = { favourite: Heart, boost: Repeat2, follow: UserPlus };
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
  const [failure, setFailure] = useState<number | "network">();
  const signIn = failure === 401;
  const connect = failure === 409;
  const [text, setText] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  async function submit(input: MastodonWrite) {
    setBusy(true);
    setFailure(undefined);
    try {
      const result = await fetch("/api/protocols/mastodon/write", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!result.ok) {
        setFailure(result.status);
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
      setFailure("network");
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
        className="max-w-md rounded-2xl! p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="mastodon-3d-surface grid size-9 shrink-0 place-items-center rounded-xl">
              <MastodonIcon reversed />
            </span>
            Mastodon actions
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            @{post.author.handle} · Replies are public.
          </DialogDescription>
        </DialogHeader>
        {signIn ? (
          <Button variant="mastodon" asChild>
            <Link href="/login">Log in to use Mastodon actions</Link>
          </Button>
        ) : null}
        {connect ? (
          <Button variant="mastodon" asChild>
            <Link href="/settings?tab=account#settings-mastodon-connection">
              Connect Mastodon in settings
            </Link>
          </Button>
        ) : null}
        {!signIn && !connect && !state ? (
          <Button
            variant="mastodon"
            disabled={busy}
            onClick={() => {
              void submit({ action: "inspect", uri: post.id });
            }}
          >
            {busy ? "Checking your account…" : "Load actions from my server"}
          </Button>
        ) : null}
        {!signIn && !connect && state ? (
          <div className="space-y-3">
            <div className="well-3d flex flex-wrap gap-2 rounded-xl p-2.5">
              {mastodonActionOptions(post.id, post.author.id, state).map(
                ({ label, input }) => {
                  const Icon = actionIcons[input.action];
                  return (
                    <Button
                      key={input.action}
                      size="sm"
                      variant={input.active ? "surface" : "mastodon"}
                      disabled={busy}
                      onClick={() => {
                        void submit(input);
                      }}
                    >
                      <Icon />
                      {label}
                    </Button>
                  );
                }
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
              <output className="chip-3d text-muted-foreground rounded-full! px-2.5 py-1 text-xs tabular-nums">
                {state.replied && !text ? "Reply posted" : `${text.length}/500`}
              </output>
              <Button
                variant="mastodon"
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
                <Send />
                Reply on Mastodon
              </Button>
            </div>
          </div>
        ) : null}
        {failure !== undefined && !signIn && !connect ? (
          <p className="text-destructive text-sm" role="alert">
            {failure === 403
              ? "Your account doesn’t have permission for this action."
              : "Your server couldn’t complete this action. Try again shortly."}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
