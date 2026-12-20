"use client";

import { suggestedPeople, sharedMessage } from "@asm/messages";
import type { ShareSelection } from "@asm/ui/lib/use-share-selection";
import { Button } from "@asm/ui/shadui/button";
import { useQuery } from "@tanstack/react-query";
import { History, Lock, MessageSquareQuote, Search, Send } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { useMessagesIdentity } from "@/components/messages/message-identity-provider";
import { toast } from "@/lib/gooey-toast";
import {
  MessagesApiError,
  createConversation,
  ensureConversationKeys,
  fetchConversationDetail,
  fetchConversationList,
  sendEncryptedMessage,
} from "@/lib/messages/client";
import type { MessagePayload } from "@/lib/messages/crypto";
import type { MessageData } from "@/lib/messages/types";
import { useMessageUserSearch } from "@/lib/messages/use-message-user-search";

import { sendPayloadWithRetry } from "./message-forward";
import { ShareTile } from "./share-tile";

interface MessageSharePickerProps {
  // The post sheet owns the selection. Forwarding uses a single recipient.
  selection?: ShareSelection;
  pending?: boolean;
  onShare?: (recipientId: string, caption: string) => Promise<void>;
  onPending?: (busy: boolean) => void;
  onSent: () => void;
}

interface ShareRecipient {
  avatarUrl: string | null;
  displayName: string;
  id: string;
  username: string;
}

// React Compiler cannot lower `throw` statements or `finally` clauses inside
// component code, so the send pipeline (key preparation, ratchet-index fetch,
// and the 409-retry) lives in this module-scoped helper. It rejects on any
// failure; the caller surfaces the error message.
export function sendPayloadToConversation(
  payload: MessagePayload,
  privateKey: CryptoKey,
  recipientId: string,
  senderId: string
): Promise<{ conversationId: string; sent: MessageData }> {
  return sendPayloadWithRetry(payload, privateKey, recipientId, senderId, {
    createConversation,
    ensureConversationKeys,
    fetchConversationDetail,
    isIndexConflict: (error) =>
      error instanceof MessagesApiError &&
      error.status === 409 &&
      typeof error.expectedIndex === "number"
        ? error.expectedIndex
        : null,
    sendEncryptedMessage,
  });
}

export async function sharePostToConversation(
  postId: string | undefined,
  url: string,
  privateKey: CryptoKey,
  recipientId: string,
  senderId: string,
  caption?: string
): Promise<void> {
  const payload = sharedMessage(postId, url, caption ?? "");
  await sendPayloadToConversation(payload, privateKey, recipientId, senderId);
}

export function MessageSharePicker({
  selection,
  pending,
  onShare,
  onPending,
  onSent,
}: MessageSharePickerProps) {
  const { user } = useSession();
  const { privateKey, status } = useMessagesIdentity();
  const [selected, setSelected] = useState<ShareRecipient | null>(null);
  const [query, setQuery] = useState("");
  const [caption, setCaption] = useState("");
  const [sendingTo, setSendingTo] = useState<string | null>(null);

  // The shared debounced people search, so this sheet and the den pickers agree
  // on when a search fires and on what a failed one leaves behind.
  const { results, searching } = useMessageUserSearch(
    query,
    status === "ready"
  );

  // People you already chat with, so sharing again doesn't need a search.
  const { data: conversations } = useQuery({
    enabled: Boolean(user),
    queryFn: () => fetchConversationList(undefined, true),
    refetchOnMount: "always",
    queryKey: ["message-share-recents", user?.id],
  });

  const recentRecipients = useMemo((): ShareRecipient[] => {
    if (!user || !conversations) {
      return [];
    }
    return suggestedPeople(conversations.items, user.id);
  }, [conversations, user]);

  const handleShare = useCallback(
    async (recipient: ShareRecipient) => {
      if (!user || !privateKey || sendingTo || !onShare) {
        return;
      }
      setSendingTo(recipient.id);
      onPending?.(true);
      try {
        await onShare(recipient.id, caption);
        toast({
          description: `Sent to ${recipient.displayName}`,
          title: "Message sent",
        });
        onSent();
      } catch (error) {
        toast({
          description:
            error instanceof Error ? error.message : "Couldn't send message",
          title: "Can't share",
          variant: "destructive",
        });
      }
      // The catch above never rethrows and the try body has no early returns,
      // so resetting here matches the previous `finally` semantics.
      setSendingTo(null);
      onPending?.(false);
    },
    [caption, privateKey, user, onSent, onShare, onPending, sendingTo]
  );

  // Render helpers are declared before any early returns so their function
  // declarations never sit in unreachable code (React Compiler cannot lower
  // hoisted declarations after a return).
  function renderSearchResults() {
    if (searching) {
      return (
        <p className="text-muted-foreground px-2 py-2 text-xs">Searching…</p>
      );
    }
    if (results.length === 0) {
      return (
        <p className="text-muted-foreground px-2 py-2 text-xs">
          No one found. You can only message people you follow.
        </p>
      );
    }
    return (
      <div className="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(min(100%,5.5rem),1fr))] gap-2 overflow-auto p-1">
        {results.map((recipient) => (
          <ShareTile
            key={recipient.id}
            title={recipient.displayName || recipient.username}
            subtitle={`@${recipient.username}`}
            avatarUrl={recipient.avatarUrl}
            selected={selection?.state(recipient).selected}
            delivered={selection?.state(recipient).delivered}
            disabled={Boolean(
              pending || sendingTo || selection?.state(recipient).delivered
            )}
            onSelect={() =>
              selection
                ? selection.toggle({
                    id: recipient.id,
                    label: recipient.displayName || recipient.username,
                    avatarUrl: recipient.avatarUrl,
                  })
                : setSelected(recipient)
            }
          />
        ))}
      </div>
    );
  }

  function renderRecentRecipients() {
    if (recentRecipients.length === 0) {
      return (
        <div className="flex flex-col items-center gap-1 py-6 text-center">
          <History className="text-muted-foreground/50 h-6 w-6" />
          <p className="text-muted-foreground max-w-56 px-2 text-xs">
            No conversations yet. Search for someone you follow to send your
            first message.
          </p>
        </div>
      );
    }
    return (
      <>
        <p className="text-muted-foreground flex items-center gap-1.5 px-2 py-1 text-sm font-medium">
          <History className="h-3 w-3" />
          Recent chats
        </p>
        <div className="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(min(100%,5.5rem),1fr))] gap-2 overflow-auto p-1">
          {recentRecipients.map((recipient) => (
            <ShareTile
              key={recipient.id}
              title={recipient.displayName || recipient.username}
              subtitle={`@${recipient.username}`}
              avatarUrl={recipient.avatarUrl}
              selected={selection?.state(recipient).selected}
              delivered={selection?.state(recipient).delivered}
              disabled={Boolean(
                pending || sendingTo || selection?.state(recipient).delivered
              )}
              onSelect={() =>
                selection
                  ? selection.toggle({
                      id: recipient.id,
                      label: recipient.displayName || recipient.username,
                      avatarUrl: recipient.avatarUrl,
                    })
                  : setSelected(recipient)
              }
            />
          ))}
        </div>
      </>
    );
  }

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center py-6">
        <div className="border-primary h-4 w-4 animate-spin rounded-full border-2 border-t-transparent" />
      </div>
    );
  }

  if (status !== "ready" || !privateKey) {
    return (
      <div className="flex flex-col items-center gap-2.5 py-4 text-center">
        <Lock className="text-muted-foreground h-6 w-6" />
        <p className="text-muted-foreground max-w-56 text-sm">
          {/* Not a privacy claim. "Encrypted" on its own reads as end-to-end,
              and this scheme is server-recoverable; the full sentence lives in
              `messages-trust` and is shown the moment there is a transcript to
              attach it to. This one is about setup, so it only has to stop
              implying a guarantee it does not make. */}
          Messages are encrypted, and the setup happens on your device. Open
          Messages once to get started.
        </p>
        <Button
          asChild
          className="h-8 rounded-full px-4 text-xs"
          variant="premium"
        >
          <Link href="/messages">Open Messages</Link>
        </Button>
      </div>
    );
  }

  const renderRecipients =
    query.trim().length > 0 ? renderSearchResults : renderRecentRecipients;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="premium-input flex h-11 items-center gap-2 px-3">
        <Search className="text-muted-foreground h-4 w-4 shrink-0" />
        <input
          className="placeholder:text-muted-foreground min-w-0 flex-1 border-0 bg-transparent text-sm shadow-none outline-none"
          onChange={(event) => {
            setSelected(null);
            setQuery(event.target.value);
          }}
          placeholder="Search people you follow…"
          value={query}
        />
      </div>

      {selected ? (
        <div className="premium-input flex h-11 items-center gap-2 px-3">
          <MessageSquareQuote className="text-muted-foreground h-4 w-4 shrink-0" />
          <input
            className="placeholder:text-muted-foreground min-w-0 flex-1 border-0 bg-transparent text-sm shadow-none outline-none"
            maxLength={500}
            onChange={(event) => setCaption(event.target.value)}
            placeholder="Add a caption (optional)…"
            value={caption}
          />
        </div>
      ) : null}
      <div className="flex max-h-64 flex-col overflow-y-auto">
        {selected ? (
          <>
            <RecipientRow
              disabled={Boolean(sendingTo)}
              recipient={selected}
              sending={Boolean(sendingTo)}
              onSelect={() => {
                void handleShare(selected);
              }}
            />
            <Button
              type="button"
              variant="ghost"
              disabled={Boolean(sendingTo)}
              onClick={() => setSelected(null)}
            >
              Change recipient
            </Button>
          </>
        ) : (
          renderRecipients()
        )}
      </div>
    </div>
  );
}

function RecipientRow({
  disabled,
  onSelect,
  recipient,
  sending,
}: {
  disabled: boolean;
  onSelect: () => void;
  recipient: ShareRecipient;
  sending: boolean;
}) {
  return (
    <button
      className="surface-3d mx-1 my-1 flex items-center gap-2.5 rounded-xl px-3 py-2 text-left motion-safe:transition-transform motion-safe:active:scale-[0.98]"
      disabled={disabled}
      onClick={onSelect}
      type="button"
    >
      <UserAvatar avatarUrl={recipient.avatarUrl} size={34} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          Send to {recipient.displayName}
        </span>
        <span className="text-muted-foreground block truncate text-xs">
          @{recipient.username}
        </span>
      </span>
      {sending ? (
        <span className="border-primary h-3.5 w-3.5 animate-spin rounded-full border-2 border-t-transparent" />
      ) : (
        <Send className="text-muted-foreground h-4 w-4 shrink-0" />
      )}
    </button>
  );
}
