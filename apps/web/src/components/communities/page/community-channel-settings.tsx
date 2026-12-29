"use client";

// oxlint-disable react/todo -- Request errors and pending controls require try/catch/finally until the compiler supports that control flow.

import type { CommunityChatRoom } from "@asm/messages";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@asm/ui/shadui/select";
import { Switch } from "@asm/ui/shadui/switch";
import { Textarea } from "@asm/ui/shadui/textarea";
import { Archive, Minus, Plus, Megaphone, LockKeyhole } from "lucide-react";
import { useState } from "react";

import { RowIcon } from "@/components/messages/details-surface";

function slowModeLabel(seconds: number) {
  if (seconds === 0) {
    return "Off";
  }
  return seconds < 60 ? `${seconds} sec` : `${seconds / 60} min`;
}
interface ChannelSettingsProps {
  onClose: () => void;
  canArchive: boolean;
  onUpdated: (channel: CommunityChatRoom) => void | Promise<void>;
  room: CommunityChatRoom;
  slug: string;
}

export default function CommunityChannelSettings({
  onClose,
  canArchive,
  onUpdated,
  room,
  slug,
}: ChannelSettingsProps) {
  const [name, setName] = useState(room.name);
  const [topic, setTopic] = useState(room.topic ?? "");
  const [slowMode, setSlowMode] = useState(room.slowModeSeconds);
  const [position, setPosition] = useState(room.sortOrder);
  const [locked, setLocked] = useState(room.locked);
  const [announcement, setAnnouncement] = useState(
    room.channelType === "ANNOUNCEMENT"
  );
  const [saving, setSaving] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const save = async (archived = false) => {
    if (saving || (archived && !canArchive)) {
      return;
    }
    setSaving(true);
    setRequestError(null);
    try {
      const response = await fetch(
        `/api/communities/${slug}/chat/channels/${room.id}`,
        {
          body: JSON.stringify(
            archived
              ? { archived: true }
              : {
                  channelType: announcement ? "ANNOUNCEMENT" : "TEXT",
                  locked,
                  name,
                  slowModeSeconds: slowMode,
                  sortOrder: position,
                  topic: topic || null,
                }
          ),
          headers: { "content-type": "application/json" },
          method: "PATCH",
        }
      );
      const result = (await response.json()) as {
        channel?: CommunityChatRoom;
        error?: string;
      };
      if (!response.ok || !result.channel) {
        throw new Error(result.error ?? "Couldn't save this channel");
      }
      await onUpdated(result.channel);
      onClose();
    } catch (error) {
      setRequestError(
        error instanceof Error ? error.message : "Couldn't save this channel"
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        await save();
      }}
    >
      <section className="surface-3d grid min-w-0 gap-3 rounded-2xl! p-3">
        <h3 className="text-sm font-semibold">Channel details</h3>
        <label
          className="grid gap-1.5 text-sm font-medium"
          htmlFor={`${room.id}-name`}
        >
          Channel name
          <Input
            id={`${room.id}-name`}
            maxLength={64}
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
        </label>
        <label
          className="grid gap-1.5 text-sm font-medium"
          htmlFor={`${room.id}-topic`}
        >
          Topic
          <Textarea
            id={`${room.id}-topic`}
            maxLength={500}
            onChange={(event) => setTopic(event.target.value)}
            placeholder="What happens in this channel?"
            value={topic}
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor={`${room.id}-slow-mode`}>Slow mode</label>
            <Select
              value={String(slowMode)}
              onValueChange={(value) => setSlowMode(Number(value))}
            >
              <SelectTrigger className="h-10 px-2" id={`${room.id}-slow-mode`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {[0, 5, 10, 30, 60, 300, 900, 3600].map((seconds) => (
                  <SelectItem key={seconds} value={String(seconds)}>
                    {slowModeLabel(seconds)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor={`${room.id}-position`}>Position</label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Decrease channel position"
                className="icon-btn-3d grid size-8 shrink-0 place-items-center rounded-full disabled:opacity-40"
                disabled={position <= 0}
                onClick={() => setPosition(position - 1)}
              >
                <Minus className="size-4" />
              </button>
              <Input
                id={`${room.id}-position`}
                className="h-10 min-w-0 px-0 text-center tabular-nums"
                inputMode="numeric"
                maxLength={4}
                onChange={(event) =>
                  setPosition(Number(event.target.value.replaceAll(/\D/g, "")))
                }
                value={position}
              />
              <button
                type="button"
                aria-label="Increase channel position"
                className="icon-btn-3d grid size-8 shrink-0 place-items-center rounded-full disabled:opacity-40"
                disabled={position >= 9999}
                onClick={() => setPosition(position + 1)}
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
        </div>
      </section>
      <section className="surface-3d divide-border/60 divide-y rounded-2xl!">
        <h3 className="px-3 py-2.5 text-sm font-semibold">
          Posting permissions
        </h3>
        <label
          className="flex cursor-pointer items-center gap-3 px-2.5 py-2"
          htmlFor={`${room.id}-announcement`}
        >
          <RowIcon icon={<Megaphone className="size-4" />} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">
              Announcement channel
            </span>
            <span className="text-muted-foreground text-xs">
              Only staff can post.
            </span>
          </span>
          <Switch
            checked={announcement}
            id={`${room.id}-announcement`}
            onCheckedChange={setAnnouncement}
          />
        </label>
        <label
          className="flex cursor-pointer items-center gap-3 px-2.5 py-2"
          htmlFor={`${room.id}-locked`}
        >
          <RowIcon icon={<LockKeyhole className="size-4" />} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">Lock channel</span>
            <span className="text-muted-foreground text-xs">
              Pause new messages.
            </span>
          </span>
          <Switch
            checked={locked}
            id={`${room.id}-locked`}
            onCheckedChange={setLocked}
          />
        </label>
      </section>
      {requestError ? (
        <p className="text-destructive text-sm" role="alert">
          {requestError}
        </p>
      ) : null}
      <div className="grid">
        <Button
          className="h-10 text-sm!"
          disabled={saving || !name.trim()}
          type="submit"
          variant="premium"
        >
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
      <div className="surface-3d rounded-2xl! p-3">
        <Button
          className="min-h-11 w-full gap-2 rounded-xl! text-sm!"
          aria-describedby={`${room.id}-archive-hint`}
          disabled={!canArchive || saving}
          onClick={async () => {
            if (confirmArchive) {
              await save(true);
            } else {
              setConfirmArchive(true);
            }
          }}
          type="button"
          variant={confirmArchive ? "destructive" : "premium-neutral"}
        >
          <Archive className="size-4" />
          {confirmArchive ? "Confirm archive channel" : "Archive channel"}
        </Button>
        {confirmArchive && (
          <Button
            type="button"
            className="mt-2 w-full"
            variant="ghost"
            disabled={saving}
            onClick={() => setConfirmArchive(false)}
          >
            Cancel
          </Button>
        )}
        <p
          id={`${room.id}-archive-hint`}
          className="text-muted-foreground mt-3 text-xs leading-relaxed"
        >
          {canArchive
            ? "Archived channels keep their history and stop accepting messages."
            : "Keep at least one channel available for the community."}
        </p>
      </div>
    </form>
  );
}
