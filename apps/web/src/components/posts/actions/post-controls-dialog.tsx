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
import { Globe2, Users, MessageCircleOff, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { SettingsChoice } from "@/components/settings/settings-choice";
import { ORANGE_GRADIENT_CLASS } from "@/components/settings/settings-section-card";
import { applyPostChanges } from "@/lib/posts/cache-sync";

const replyIcons = {
  everyone: Globe2,
  followers: Users,
  closed: MessageCircleOff,
};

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
        className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden rounded-3xl! p-0"
        onClick={(event) => event.stopPropagation()}
      >
        <DialogHeader className="border-border/60 flex-row items-center gap-3 border-b px-4 py-4 pr-14 sm:pl-5">
          <span
            className={`grid size-10 shrink-0 place-items-center rounded-xl ${ORANGE_GRADIENT_CLASS}`}
          >
            <Pencil className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 space-y-1">
            <DialogTitle className="leading-tight">
              Edit post and replies
            </DialogTitle>
            <DialogDescription className="text-xs leading-5">
              {reason ??
                `${MAX_POST_EDITS - (post.editCount ?? 0)} of ${MAX_POST_EDITS} edits left in the first 24 hours.`}
            </DialogDescription>
          </div>
        </DialogHeader>
        <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {!reason && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="post-edit-text"
                  className="text-sm font-semibold"
                >
                  Post text
                </label>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {text.length} / {max}
                </span>
              </div>
              <Textarea
                id="post-edit-text"
                rows={4}
                disabled={busy}
                className="max-h-52 min-h-28 resize-y leading-relaxed"
                maxLength={max}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                Changes add an Edited label to your post.
              </p>
            </div>
          )}
          <fieldset className="grid min-w-0 gap-2">
            <legend className="mb-2 text-sm font-semibold">
              Who can reply or leave an Eddie?
            </legend>
            {REPLY_OPTIONS.map((option) => (
              <SettingsChoice
                key={option.value}
                name="replies"
                icon={replyIcons[option.value]}
                label={option.label}
                selected={policy === option.value}
                disabled={busy}
                onSelect={() => setPolicy(option.value)}
              />
            ))}
            <p className="text-muted-foreground text-xs leading-5">
              Existing replies stay visible. You can change this anytime.
            </p>
          </fieldset>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </div>
        <div className="border-border/60 flex shrink-0 justify-end gap-2.5 border-t p-4 sm:px-5 max-sm:[&>button]:flex-1">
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
