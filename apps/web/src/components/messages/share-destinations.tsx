"use client";

import { ChannelShare } from "@asm/messages";
import { Button } from "@asm/ui/shadui/button";
import { Input } from "@asm/ui/shadui/input";
import { useEffect, useReducer, useState } from "react";

import UserAvatar from "@/components/layouts/user/user-avatar";
import { communityChatUiEnabled } from "@/lib/communities/chat-features";
import { toast } from "@/lib/gooey-toast";

import { MessageIdentityProvider } from "./message-identity-provider";
import { MessageSharePicker } from "./message-share-picker";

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
  url,
  close,
}: {
  postId?: string;
  url: string;
  close: () => void;
}) {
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
              className={`${groups === Boolean(i) ? "btn-3d" : "btn-3d-gray"} min-h-11 rounded-xl! text-sm font-medium motion-safe:transition-transform motion-safe:active:scale-95`}
              onClick={() => setGroups(Boolean(i))}
            >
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
          <Channels url={url} close={close} />
        ) : (
          <MessageIdentityProvider>
            <MessageSharePicker postId={postId} url={url} onSent={close} />
          </MessageIdentityProvider>
        )}
      </div>
    </div>
  );
}

function Channels({ url, close }: { url: string; close: () => void }) {
  const [caption, setCaption] = useState("");
  const [view, setView] = useState<ReturnType<ChannelShare["snapshot"]>>();
  const [flow] = useReducer(
    (value: ChannelShare) => value,
    undefined,
    () =>
      new ChannelShare({
        inbox: () => request("/api/communities/chat-inbox"),
        channels: (slug) =>
          request(`/api/communities/${encodeURIComponent(slug)}/chat/channels`),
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
      <h3 className="font-semibold wrap-anywhere">{view.title}</h3>
      {view.busy ? <output>Working…</output> : null}
      {view.error ? <p role="alert">{view.error}</p> : null}
      {view.confirm ? (
        <div className="surface-3d grid min-w-0 gap-3 p-3">
          <p>
            Everyone with channel access can see this link and your caption.
          </p>
          <p className="text-muted-foreground truncate">{url}</p>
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
              void flow.send(url, caption);
            }}
          >
            Send to channel
          </Button>
        </div>
      ) : null}
      {view.rows.length ? (
        <div className="grid max-h-72 gap-2 overflow-auto p-1">
          {view.rows.map((row) => (
            <button
              type="button"
              key={row.id}
              disabled={view.busy}
              onClick={() => {
                void flow.choose(row.id);
              }}
              className="surface-3d flex min-w-0 items-center gap-3 p-3 text-left motion-safe:transition-transform motion-safe:active:scale-[0.98]"
            >
              <UserAvatar size={38} avatarUrl={row.avatarUrl} />
              <span className="min-w-0">
                <strong className="block truncate">{row.title}</strong>
                <span className="text-muted-foreground block truncate">
                  {row.subtitle}
                </span>
              </span>
            </button>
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
      {view.back ? (
        <button
          type="button"
          disabled={view.busy}
          className="btn-3d-gray min-h-11"
          onClick={() => flow.back()}
        >
          Back
        </button>
      ) : null}
    </div>
  );
}
