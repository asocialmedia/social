"use client";
import { sendChannelShare, ChannelShare, shareExcerpt } from "@asm/messages";
import type { ShareAuthor } from "@asm/messages";
import { useShareSelection, targetKey } from "@asm/ui/lib/use-share-selection";
import type { ShareSelection } from "@asm/ui/lib/use-share-selection";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { ArrowLeft, X, Hash, Send, Users, MessagesSquare } from "lucide-react";
import Image from "next/image";
import { useEffect, useReducer, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { communityChatUiEnabled } from "@/lib/communities/chat-features";
import { toast } from "@/lib/gooey-toast";

import {
  useMessagesIdentity,
  MessageIdentityProvider,
} from "./message-identity-provider";
import {
  sharePostToConversation,
  MessageSharePicker,
} from "./message-share-picker";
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
const uuid = () => crypto.randomUUID();
const sendChannel: Parameters<typeof sendChannelShare>[2] = (slug, id, input) =>
  request(
    `/api/communities/${encodeURIComponent(slug)}/chat/rooms/${encodeURIComponent(id)}/messages`,
    input
  );
interface Props {
  attempts: Map<string, string>;
  pending: boolean;
  setPending: (pending: boolean) => void;
  postId?: string;
  author?: ShareAuthor;
  preview: string;
  thumbnail?: string | null;
  url: string;
  close: () => void;
}
export function ShareDestinations(props: Props) {
  return (
    <MessageIdentityProvider>
      <Destinations {...props} />
    </MessageIdentityProvider>
  );
}
function Destinations({
  postId,
  author,
  preview,
  thumbnail,
  url,
  close,
  attempts,
  pending,
  setPending,
}: Props) {
  const { user } = useSession();
  const { privateKey } = useMessagesIdentity();
  const [groups, setGroups] = useState(false);
  const selection = useShareSelection(
    (target, caption) => {
      if (target.slug) {
        return sendChannelShare(
          attempts,
          uuid,
          sendChannel,
          target.slug,
          target.id,
          url,
          caption
        );
      }
      if (!privateKey || !user) {
        return Promise.reject(new Error("Messages locked"));
      }
      return sharePostToConversation(
        postId,
        url,
        privateKey,
        target.id,
        user.id,
        caption
      );
    },
    setPending,
    (count) => {
      toast({
        title: count === 1 ? "Post shared" : `Shared to ${count} chats`,
      });
      close();
    }
  );
  const { targets, failed, progress } = selection;
  let action =
    targets.length === 1 ? "Send post" : `Send to ${targets.length} chats`;
  if (failed) {
    action = `Retry · ${targets.length}`;
  }
  if (pending) {
    action = `Sending ${progress} of ${targets.length}`;
  }
  const card = (
    <article className="surface-3d text-foreground grid min-w-0 gap-2 rounded-2xl! p-3 text-sm">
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
      <div className="grid min-w-0 gap-2">
        <p className="line-clamp-3 flex-1 wrap-anywhere">
          {shareExcerpt(preview)}
        </p>
        {thumbnail ? (
          <Image
            width={480}
            height={200}
            className="h-40 w-full rounded-xl object-cover"
            alt=""
            src={thumbnail}
            unoptimized
          />
        ) : null}
      </div>
    </article>
  );
  return (
    <div className="grid min-w-0 gap-3">
      <div
        className={`grid min-w-0 gap-3 overflow-y-auto overscroll-contain p-1 ${targets.length ? "max-h-[clamp(12rem,calc(92dvh-24rem),32rem)]" : "max-h-[clamp(14rem,calc(92dvh-13rem),36rem)]"}`}
      >
        {card}
        {communityChatUiEnabled ? (
          <div className="segmented-3d grid grid-cols-2 gap-1 rounded-2xl! p-1">
            {["People", "Communities"].map((label, index) => (
              <button
                key={label}
                type="button"
                disabled={pending}
                aria-pressed={groups === Boolean(index)}
                onClick={() => setGroups(Boolean(index))}
                className={`${groups === Boolean(index) ? "segment-3d-orange text-white" : "text-muted-foreground hover:bg-muted"} flex min-h-10 items-center justify-center gap-2 rounded-xl! text-sm! font-semibold! motion-safe:transition-transform motion-safe:active:scale-95`}
              >
                {index ? <Users size={16} /> : <MessagesSquare size={16} />}
                {label}
              </button>
            ))}
          </div>
        ) : null}
        <div
          key={String(groups)}
          className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 min-w-0"
        >
          {groups ? (
            <Channels selection={selection} pending={pending} />
          ) : (
            <MessageSharePicker
              selection={selection}
              pending={pending}
              onSent={close}
            />
          )}
        </div>
      </div>
      {targets.length ? (
        <div className="border-border motion-safe:animate-in motion-safe:slide-in-from-bottom-2 grid min-w-0 gap-2 border-t pt-3">
          <div
            className="flex gap-2 overflow-x-auto p-1"
            aria-label="Selected chats"
          >
            {targets.map((t) => (
              <button
                type="button"
                disabled={pending}
                aria-label={`Remove ${t.label}`}
                key={targetKey(t)}
                onClick={() => selection.toggle(t)}
                className="chip-3d-raised flex max-w-64 shrink-0 items-center gap-2 rounded-full! py-1 pr-3 pl-1 text-xs font-semibold"
              >
                <UserAvatar size={26} avatarUrl={t.avatarUrl} seed={t.label} />
                <span className="truncate">{t.label}</span>
                <X size={14} className="shrink-0" />
              </button>
            ))}
          </div>
          {selection.hasChannels ? (
            <p className="text-muted-foreground text-xs">
              Everyone with channel access can see the post and caption.
            </p>
          ) : null}
          {failed ? (
            <p role="alert" className="text-destructive text-xs">
              Couldn’t send to {failed}. Only unsent chats remain selected.
            </p>
          ) : null}
          <Input
            aria-label="Optional caption"
            placeholder="Add a caption…"
            disabled={pending}
            maxLength={500}
            value={selection.caption}
            onChange={(e) => selection.setCaption(e.target.value)}
          />
          <Button
            type="button"
            variant="premium"
            className="h-12 w-full gap-2 rounded-full! text-sm! motion-safe:transition-transform motion-safe:active:scale-[0.98]"
            disabled={pending}
            onClick={() => {
              void selection.submit();
            }}
          >
            <Send
              className={pending ? "motion-safe:animate-pulse" : ""}
              size={18}
            />
            <span aria-live="polite">{action}</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Channels({
  selection,
  pending,
}: {
  selection: ShareSelection;
  pending: boolean;
}) {
  const [view, setView] = useState<ReturnType<ChannelShare["snapshot"]>>();
  const [flow] = useReducer(
    (value: ChannelShare) => value,
    undefined,
    () =>
      new ChannelShare({
        inbox: () => request("/api/communities/chat-inbox?share=1"),
        channels: (slug) =>
          request(
            `/api/communities/${encodeURIComponent(slug)}/chat/channels?share=1`
          ),
        update: setView,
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
            disabled={pending || view.busy}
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
      {view.rows.length ? (
        <div className="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(min(100%,5.5rem),1fr))] gap-2 overflow-auto p-1">
          {view.rows.map((row) => (
            <ShareTile
              key={row.id}
              title={row.title}
              subtitle={row.subtitle}
              avatarUrl={row.avatarUrl}
              channel={view.back}
              selected={
                view.community &&
                selection.state({ slug: view.community.slug, id: row.id })
                  .selected
              }
              delivered={
                view.community &&
                selection.state({ slug: view.community.slug, id: row.id })
                  .delivered
              }
              disabled={
                pending ||
                view.busy ||
                Boolean(
                  view.community &&
                  selection.state({ slug: view.community.slug, id: row.id })
                    .delivered
                )
              }
              onSelect={() => {
                if (view.community) {
                  selection.toggle({
                    slug: view.community.slug,
                    id: row.id,
                    label: `a/${view.community.slug} · ${row.title}`,
                    avatarUrl: row.avatarUrl,
                  });
                } else {
                  void flow.choose(row.id);
                }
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
