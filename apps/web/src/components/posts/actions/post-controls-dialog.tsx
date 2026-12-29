"use client";

import {
  editUnavailable,
  MAX_POST_EDITS,
  POST_TEXT_LIMIT,
  REPLY_OPTIONS,
} from "@asm/config/post-controls";
import type { PostData } from "@asm/db";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@asm/ui/shadui/dialog";
import { Textarea } from "@asm/ui/shadui/textarea";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { applyPostChanges } from "@/lib/posts/cache-sync";

export function PostControlsDialog({
  post,
  close,
}: {
  post: PostData;
  close: () => void;
}) {
  const client = useQueryClient();
  const router = useRouter();
  const [text, setText] = useState(post.content);
  const [policy, setPolicy] = useState(post.replyPolicy ?? "everyone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reason = editUnavailable(post);
  const edited = !reason && text.trim() !== post.content.trim();
  const changed = policy !== (post.replyPolicy ?? "everyone");
  const max = post.isGust ? 900 : POST_TEXT_LIMIT;
  async function save() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/posts/${post.id}/controls`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(changed ? { replyPolicy: policy } : {}),
          ...(edited ? { content: text, editCount: post.editCount ?? 0 } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Couldn’t save changes.");
        setBusy(false);
        return;
      }
      applyPostChanges(client, post.id, data.post);
      router.refresh();
      close();
    } catch (error_) {
      setError(
        error_ instanceof Error ? error_.message : "Couldn’t save changes."
      );
      setBusy(false);
    }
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
        data-card-interactive
        className="max-h-[90dvh] overflow-y-auto rounded-2xl!"
        onClick={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>Edit post and replies</DialogTitle>
          <DialogDescription>
            {reason ??
              `You have ${MAX_POST_EDITS - (post.editCount ?? 0)} edits left in the first 24 hours. Changes show an Edited label.`}
          </DialogDescription>
        </DialogHeader>
        {!reason && (
          <div>
            <Textarea
              aria-label="Post text"
              rows={5}
              maxLength={max}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <p className="text-muted-foreground mt-1 text-right text-xs tabular-nums">
              {text.length}/{max}
            </p>
          </div>
        )}
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">
            Who can reply or leave an Eddie?
          </legend>
          {REPLY_OPTIONS.map((option) => (
            <label
              key={option.value}
              className="border-border/60 flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 text-sm has-checked:border-orange-500 has-checked:bg-orange-500/5"
            >
              <input
                className="premium-radio"
                type="radio"
                name="replies"
                checked={policy === option.value}
                onChange={() => setPolicy(option.value)}
              />
              {option.label}
            </label>
          ))}
          <p className="text-muted-foreground text-xs">
            Existing replies stay visible. You can change this anytime.
          </p>
        </fieldset>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="premium-neutral" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            variant="premium"
            onClick={save}
            disabled={busy || (!edited && !changed) || (edited && !text.trim())}
          >
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
