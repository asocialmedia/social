"use client";

import { ChannelShare, shareExcerpt } from "@asm/messages";
import type { ShareAuthor } from "@asm/messages";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import {
  ArrowLeft,
  Eye,
  Hash,
  Send,
  Users,
  MessagesSquare,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useReducer, useState } from "react";

import UserAvatar from "@/components/layouts/user/user-avatar";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { communityChatUiEnabled } from "@/lib/communities/chat-features";
import { toast } from "@/lib/gooey-toast";

import { MessageIdentityProvider } from "./message-identity-provider";
import { MessageSharePicker } from "./message-share-picker";
import { ShareTile } from "./share-tile";

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, {
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!response.ok) {
    throw new Error("Chat unavailable");
  }
  return response.json();
}
export function ShareDestinations({
  postId,
  author,
  preview,
  thumbnail,
  url,
  close,
  attempts,
  pending,
  setPending,
}: {
  attempts: Map<string, string>;
  pending: boolean;
  setPending: (pending: boolean) => void;
  postId?: string;
  author?: ShareAuthor;
  preview: string;
  thumbnail?: string | null;
  url: string;
  close: () => void;
}) {
  const card = (
    <article className="grid min-w-0 gap-2 text-sm">
      {author ? (
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatar
            size={36}
            avatarUrl={author.avatarUrl}
            seed={author.handle}
          />
          <div className="min-w-0 flex-1">
            <strong className="block truncate">{author.name}</strong>
            {author.handle ? (
              <p className="text-muted-foreground truncate text-xs">
                @{author.handle}
              </p>
            ) : null}
          </div>
          {author.network === "Bluesky" ? (
            <span className="inline-flex">
              <BlueskyIcon tooltip={false} className="size-5" />
              <span className="sr-only">Bluesky</span>
            </span>
          ) : (
            <span className="chip-3d px-2 py-1 text-xs font-semibold">
              {author.network}
            </span>
          )}
        </div>
      ) : null}
      <div className="flex min-w-0 items-center gap-3">
        <p className="line-clamp-3 flex-1 wrap-anywhere">
          {shareExcerpt(preview)}
        </p>
        {thumbnail ? (
          <Image
            width={68}
            height={68}
            className="size-17 rounded-xl object-cover"
            alt=""
            src={thumbnail}
            unoptimized
          />
        ) : null}
      </div>
    </article>
  );
  const [groups, setGroups] = useState(false);
  return (
    <div className="grid gap-3">
      {communityChatUiEnabled ? (
        <div className="grid grid-cols-2 gap-2">
          {["People", "Communities"].map((label, i) => (
            <button
              type="button"
              aria-pressed={groups === Boolean(i)}
              key={label}
              className={`${groups === Boolean(i) ? "btn-3d" : "btn-3d-gray"} flex min-h-11 items-center justify-center gap-2 rounded-xl! text-sm font-medium motion-safe:transition-transform motion-safe:active:scale-95`}
              disabled={pending}
              onClick={() => setGroups(Boolean(i))}
            >
              {i === 0 ? <MessagesSquare size={17} /> : <Users size={17} />}{" "}
              {label}
            </button>
          ))}
        </div>
      ) : null}
      <div
        key={groups ? "channels" : "people"}
        className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1"
      >
        {groups ? (
          <Channels
            attempts={attempts}
            setPending={setPending}
            card={card}
            url={url}
            close={close}
          />
        ) : (
          <MessageIdentityProvider>
            <div className="surface-3d mb-3 min-w-0 p-3">{card}</div>
            <MessageSharePicker
              onPending={setPending}
              postId={postId}
              url={url}
              onSent={close}
            />
          </MessageIdentityProvider>
        )}
      </div>
    </div>
  );
}

function Channels({
  attempts,
  setPending,
  url,
  close,
  card,
}: {
  url: string;
  close: () => void;
  attempts: Map<string, string>;
  setPending: (pending: boolean) => void;
  card: React.ReactNode;
}) {
  const [caption, setCaption] = useState("");
  const [view, setView] = useState<ReturnType<ChannelShare["snapshot"]>>();
  const [flow] = useReducer(
    (value: ChannelShare) => value,
    undefined,
    () =>
      new ChannelShare({
        attempts,
        inbox: () => request("/api/communities/chat-inbox?share=1"),
        channels: (slug) =>
          request(
            `/api/communities/${encodeURIComponent(slug)}/chat/channels?share=1`
          ),
        send: (slug, id, input) =>
          request(
            `/api/communities/${encodeURIComponent(slug)}/chat/rooms/${encodeURIComponent(id)}/messages`,
            input
          ),
        update: setView,
        uuid: () => crypto.randomUUID(),
        done: () => {
          toast({ title: "Shared in channel" });
          close();
        },
      })
  );
  useEffect(() => {
    void flow.load();
  }, [flow]);
  if (!view) {
    return null;
  }
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <div className="flex items-center gap-3">
        {view.back ? (
          <button
            type="button"
            aria-label="Back"
            disabled={view.busy}
            className="icon-btn-3d grid size-11 place-items-center"
            onClick={() => flow.back()}
          >
            <ArrowLeft size={19} />
          </button>
        ) : null}
        {view.community ? (
          <UserAvatar size={44} avatarUrl={view.community.avatarUrl} />
        ) : null}
        <div className="min-w-0">
          {view.community ? (
            <p className="text-muted-foreground truncate text-xs">
              a/{view.community.slug}
            </p>
          ) : null}
          <h3 className="flex items-center gap-1 font-semibold wrap-anywhere">
            {view.channelName ? <Hash size={16} /> : null}
            {view.channelName ?? view.title}
          </h3>
        </div>
      </div>
      {view.busy ? <output>Working…</output> : null}
      {view.error ? <p role="alert">{view.error}</p> : null}
      {view.confirm ? (
        <div className="surface-3d grid min-w-0 gap-3 p-3">
          {card}
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            <Eye size={15} />
            Visible to everyone with channel access
          </p>
          <Input
            aria-label="Optional caption"
            placeholder="Optional caption"
            maxLength={500}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            disabled={view.busy}
          />
          <Button
            type="button"
            variant="premium"
            disabled={view.busy}
            onClick={() => {
              setPending(true);
              void flow.send(url, caption).finally(() => setPending(false));
            }}
          >
            <Send size={16} /> Send to channel
          </Button>
        </div>
      ) : null}
      {view.rows.length ? (
        <div className="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(min(100%,5.5rem),1fr))] gap-2 overflow-auto p-1">
          {view.rows.map((row) => (
            <ShareTile
              key={row.id}
              title={row.title}
              subtitle={row.subtitle}
              avatarUrl={row.avatarUrl}
              channel={view.back}
              disabled={view.busy}
              onSelect={() => {
                void flow.choose(row.id);
              }}
            />
          ))}
        </div>
      ) : null}
      {!view.busy && !view.confirm && !view.rows.length && !view.error ? (
        <p>
          {view.back
            ? "No writable channels here."
            : "Join a community to share in its channels."}
        </p>
      ) : null}
      {view.error && !view.rows.length && !view.back ? (
        <Button
          type="button"
          onClick={() => {
            void flow.load();
          }}
        >
          Retry
        </Button>
      ) : null}
    </div>
  );
}
