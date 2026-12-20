"use client";

import type {
  BubbleEntranceRegistry,
  MessageReactionSummary,
} from "@asm/messages";
import { sharedPostTarget } from "@asm/messages";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@asm/ui/shadui/tooltip";
import {
  Check,
  Clock3,
  RotateCcw,
  Copy,
  MessageSquareQuote,
  MoreHorizontal,
  Pencil,
} from "lucide-react";
import { useCallback, useState } from "react";
import type { RefObject } from "react";

import UserAvatar from "@/components/layouts/user/user-avatar";
import { SharedPostText } from "@/components/messages/shared-post-text";
import type { MessagePayload } from "@/lib/messages/crypto";
import { isStickerMessagePayload } from "@/lib/messages/crypto";
import { isWithinEditWindow } from "@/lib/messages/edit-window";
import { cn, formatRelativeDate } from "@/lib/utils";

import { bubbleRoundingClasses } from "./message-bubble-shape";
import type { BubblePosition } from "./message-bubble-shape";
import { MessageLinkEmbed } from "./message-link-embed";
import { MessageMediaAlbum } from "./message-media-album";
import { PostEmbed } from "./post-embed";
import { SavableSticker } from "./savable-sticker";
import { useBubbleEntrance } from "./use-bubble-entrance";

interface MessageBubbleProps {
  deliveryState?: "sending" | "failed" | "acknowledged";
  onRetrySend?: () => void;
  entrances?: BubbleEntranceRegistry;
  entrance?: "outgoing" | "incoming";
  onEntranceEnd?: () => void;
  entranceRef?: RefObject<HTMLDivElement | null>;
  content: MessagePayload | null;
  isDecrypting: boolean;
  message: {
    ciphertext: string;
    createdAt: Date;
    deletedAt: Date | null;
    editedAt: Date | string | null;
    id: string;
    iv: string;
    reactions?: MessageReactionSummary[];
    ratchetIndex: number;
    sender?: {
      id: string;
      username: string;
      displayName: string;
      avatarUrl: string | null;
    } | null;
    senderId: string;
  };
  myUserId: string;
  onEdit?: () => void;
  onReact?: (emoji: string) => void;
  reactionPending?: boolean;
  onMoreOptions?: (rect: DOMRect) => void;
  onReply?: () => void;
  quote: { senderName: string; content: string } | null;
  quotePending: boolean;
  // Where this message sits in its sender-run. Drives both the corner rounding
  // (a run reads as one block) and whether the peer avatar is drawn.
  position: BubblePosition;
  /** True while the transcript is in select mode (hides hover actions). */
  selectionActive: boolean;
  // True briefly after a search jump lands on this message. Sweeps a single
  // white shimmer across the bubble box only (see msg-jump-shimmer), leaving
  // the rest of the row untouched.
  jumpShimmer?: boolean;
  // Whether this row carries its sender's name. Decided by the thread from the
  // conversation type and the row's place in its run (see shouldShowSenderName),
  // so the rule lives in one place and the bubble only draws the answer. False
  // for every DM, which is why the DM transcript renders exactly as it did.
  showSenderName?: boolean;
  // What to print when a den bubble's sender did not resolve. Passed in rather
  // than imported so the fallback is decided beside the same logic that asks for
  // the name, and the bubble stays about drawing.
  unknownSenderName: string;
}

export function MessageBubble(props: MessageBubbleProps) {
  if (!props.content || props.isDecrypting || props.message.deletedAt) {
    return <MessageBubbleContent {...props} />;
  }
  return <ReadyMessageBubble key={props.message.id} {...props} />;
}

function ReadyMessageBubble(props: MessageBubbleProps) {
  const { entrances, message, myUserId } = props;
  const direction = message.senderId === myUserId ? "outgoing" : "incoming";
  const [entering, finishEntrance, entranceRef] = useBubbleEntrance(
    entrances,
    message.id,
    direction
  );
  let entrance: MessageBubbleProps["entrance"];
  if (entering) {
    entrance = direction;
  }
  return (
    <MessageBubbleContent
      {...props}
      entrance={entrance}
      onEntranceEnd={finishEntrance}
      entranceRef={entranceRef}
    />
  );
}

function MessageBubbleContent({
  deliveryState,
  onRetrySend,
  entrance,
  onEntranceEnd,
  entranceRef,
  content,
  isDecrypting,
  message,
  myUserId,
  onEdit,
  onReact,
  reactionPending = false,
  onMoreOptions,
  onReply,
  quote,
  quotePending,
  position,
  selectionActive,
  jumpShimmer,
  showSenderName = false,
  unknownSenderName,
}: MessageBubbleProps) {
  const mine = message.senderId === myUserId;
  const hasReactions = Boolean(message.reactions?.length && onReact);
  // Media albums render as bare collages (their own frames), unlike text/post
  // messages which sit in a tinted bubble.
  const isMedia = content?.type === "media";
  const [copied, setCopied] = useState(false);
  // Edit is a sender-only, time-boxed affordance. Computed at render so an
  // expired window stops offering an action the server would reject; a message
  // whose window lapses while mounted simply 409s and surfaces the error.
  const canEdit =
    Boolean(onEdit) && mine && isWithinEditWindow(message.createdAt);
  // The peer avatar marks the end of a run, so it rides the last row (solo or
  // bottom); earlier rows reserve a same-width spacer to keep the column aligned.
  const showAvatar = !mine && (position === "solo" || position === "bottom");
  const roundingClasses = bubbleRoundingClasses(position, mine);

  // Only the last row of a peer group carries the avatar; earlier rows render a
  // same-width spacer so the bubbles stay aligned in one column. Built as a
  // variable so the JSX stays free of nested ternaries.
  let avatarNode: React.ReactNode = null;
  if (showAvatar) {
    avatarNode = (
      <span className={cn("w-7 shrink-0", hasReactions && "mb-[22px]")}>
        <UserAvatar avatarUrl={message.sender?.avatarUrl ?? null} size={28} />
      </span>
    );
  } else if (!mine) {
    avatarNode = <span aria-hidden className="w-7 shrink-0" />;
  }

  // The byline. Above the bubble and left-aligned with it, on the row that starts
  // a sender-run -- the row that already carries the tighter top rounding and the
  // time divider, so it has somewhere to put a name without changing the shape of
  // the run below it.
  let senderNameNode: React.ReactNode = null;
  if (showSenderName) {
    senderNameNode = (
      <span className="text-muted-foreground mb-0.5 block truncate text-xs font-medium">
        {message.sender?.displayName ||
          message.sender?.username ||
          unknownSenderName}
      </span>
    );
  }

  const copyText = useCallback(async () => {
    let text = "";
    if (content?.type === "text") {
      text = content.content;
    } else if (content?.type === "post" || content?.type === "media") {
      text = content.content ?? "";
    }
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // best-effort
    }
  }, [content]);

  const shared =
    content?.type === "text" ? sharedPostTarget(content.content) : null;
  const standaloneCard =
    !quote &&
    !quotePending &&
    ((shared && !shared.caption.trim()) ||
      (content?.type === "post" && !content.content?.trim()));
  function renderContent() {
    if (isDecrypting) {
      return (
        <div className="flex items-center gap-1.5 py-0.5">
          <span className="inline-block h-3.5 w-24 animate-pulse rounded bg-current opacity-30" />
        </div>
      );
    }
    if (content === null) {
      return <span className="italic opacity-70">Unreadable message</span>;
    }
    if (content.type === "text" && shared) {
      return <SharedPostText content={content.content} />;
    }
    if (content.type === "text") {
      return (
        <>
          <p className="min-w-0 break-words whitespace-pre-wrap">
            <SharedPostText content={content.content} />
            <EditedMarker
              editedAt={message.editedAt}
              mine={mine}
              onColoredBubble={onColoredBubble}
            />
          </p>
          <MessageLinkEmbed content={content.content} mine={mine} />
        </>
      );
    }
    if (content.type === "media") {
      if (isStickerMessagePayload(content)) {
        return (
          <SavableSticker
            url={content.url}
            mediaId={content.sticker.mediaId}
            messageId={message.id}
          />
        );
      }
      return (
        <MessageMediaAlbum
          content={content}
          messageId={message.id}
          mine={mine}
        />
      );
    }
    // Post share: an optional caption the sender typed, above the embed card.
    return (
      <>
        {content.content ? (
          <p className="mb-1 min-w-0 break-words whitespace-pre-wrap">
            {content.content}
          </p>
        ) : null}
        <PostEmbed postId={content.postId} mine={mine} />
      </>
    );
  }

  if (message.deletedAt) {
    return (
      <div
        className={cn(
          "flex items-end gap-2",
          mine ? "justify-end" : "justify-start"
        )}
      >
        {mine ? null : (
          <UserAvatar avatarUrl={message.sender?.avatarUrl ?? null} size={28} />
        )}
        <div
          className={cn(
            "text-muted-foreground/60 border-border/40 my-0.5 max-w-[85%] min-w-0 border border-dashed px-3.5 py-2 text-xs italic sm:max-w-[75%]",
            roundingClasses
          )}
        >
          This message was deleted
        </div>
      </div>
    );
  }

  // While the payload is being decrypted the bubble is hidden entirely; the
  // thread shows one aggregate "decrypting" line instead of a spinner on
  // every message, which gets noisy on long chats.
  if (isDecrypting) {
    return null;
  }

  // A bare media collage has no tint to sit on, so its reply quote brings its
  // own neutral surface; inside a bubble the quote is one step darker than the
  // bubble tint. Precomputed as plain strings to keep the JSX ternary-free.
  let quoteSurfaceClass = "bg-muted/40";
  if (isMedia) {
    quoteSurfaceClass = "border-border/50 bg-muted/50 border";
  } else if (mine) {
    quoteSurfaceClass = "bg-black/20";
  }

  let bubbleClass: string;
  if (isMedia || standaloneCard) {
    // Media albums carry their own rounded frames, so they opt out of the
    // colored bubble entirely: no background, border, shadow, or padding.
    bubbleClass = "flex flex-col items-start text-sm";
  } else if (mine) {
    // The own-bubble recipe lives in `@layer components` so a DM chat theme can
    // repaint it through the thread's `--chat-accent-*` custom properties. No
    // gradient/shadow utility may sit next to it: utilities outrank the layer and
    // would silently pin the bubble to the default accent.
    bubbleClass = cn(
      "bubble-sent px-3.5 py-2 text-sm text-white",
      // Corner shaping: the thread-edge corners tighten across a run's seams so
      // it reads as one block, while the inner corners stay round.
      roundingClasses
    );
  } else {
    bubbleClass = cn("px-3.5 py-2 text-sm", "bubble-received", roundingClasses);
  }
  const onColoredBubble = mine && !isMedia && !standaloneCard;

  // Both the resolved quote and its reserved placeholder share one box shape,
  // so the parent payload landing never changes this block's height.
  const quoteBoxClass = cn(
    "mb-1.5 flex items-center gap-2 overflow-hidden rounded-lg py-1.5 pr-2.5 pl-2 text-xs",
    quoteSurfaceClass
  );
  let quoteBlock: React.ReactNode = null;
  if (quote) {
    quoteBlock = (
      <div className={quoteBoxClass}>
        <MessageSquareQuote
          className={cn(
            "h-3.5 w-3.5 shrink-0",
            onColoredBubble ? "text-white/70" : "text-muted-foreground"
          )}
        />
        <div className="min-w-0">
          <span
            className={cn(
              "block truncate font-semibold",
              onColoredBubble ? "text-white/90" : "text-foreground"
            )}
          >
            {quote.senderName}
          </span>
          <span
            className={cn(
              "block truncate",
              onColoredBubble ? "text-white/70" : "text-muted-foreground"
            )}
          >
            {quote.content}
          </span>
        </div>
      </div>
    );
  } else if (quotePending) {
    // Reserved space for a reply quote whose parent payload has not decrypted
    // yet; the same box means the parent landing does not re-measure the row.
    quoteBlock = (
      <div className={quoteBoxClass}>
        <MessageSquareQuote
          className={cn(
            "h-3.5 w-3.5 shrink-0 opacity-50",
            onColoredBubble ? "text-white/70" : "text-muted-foreground"
          )}
        />
        <div className="min-w-0 flex-1">
          <span
            className={cn(
              "block h-4 w-16 animate-pulse rounded",
              onColoredBubble ? "bg-white/25" : "bg-muted-foreground/20"
            )}
          />
          <span
            className={cn(
              "block h-4 w-3/4 animate-pulse rounded",
              onColoredBubble ? "bg-white/25" : "bg-muted-foreground/20"
            )}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "group flex items-end gap-2",
        mine ? "justify-end" : "justify-start"
      )}
    >
      {/* A peer group shows one avatar on its last row; earlier rows keep a
          spacer of the same width so the bubbles never jump. */}
      {avatarNode}

      <div
        className={cn(
          "max-w-[85%] min-w-0 flex-col sm:max-w-[75%]",
          mine ? "items-end" : "items-start",
          "flex"
        )}
      >
        {/* Inside the width cap, so a long name truncates with the bubble rather
            than pushing the row wider than the transcript. */}
        {senderNameNode ? (
          <span className="flex w-full min-w-0 justify-start">
            {senderNameNode}
          </span>
        ) : null}
        <div className="flex max-w-full min-w-0 items-end gap-1.5">
          {/* Desktop: inline actions revealed on hover/focus. Hidden in select
              mode so a click toggles the row instead of hitting an action, and
              the destructive action moved into the options menu. */}
          {selectionActive ? null : (
            <div
              inert={Boolean(deliveryState)}
              className={cn(
                "flex items-center gap-0.5 transition-opacity duration-150",
                "opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-sm:hidden",
                deliveryState && "pointer-events-none invisible",
                mine ? "order-first" : "order-last"
              )}
            >
              <BubbleAction
                ariaLabel="Copy message"
                icon={
                  copied ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )
                }
                onClick={() => {
                  void copyText();
                }}
              />
              {onReply ? (
                <BubbleAction
                  ariaLabel="Reply"
                  icon={<MessageSquareQuote className="h-3.5 w-3.5" />}
                  onClick={onReply}
                />
              ) : null}
              {canEdit && onEdit ? (
                <BubbleAction
                  ariaLabel="Edit message"
                  icon={<Pencil className="h-3.5 w-3.5" />}
                  onClick={onEdit}
                />
              ) : null}
              <button
                aria-label="More options"
                className="text-muted-foreground hover:bg-muted/60 flex h-6 w-6 items-center justify-center rounded-md transition-colors"
                data-open-options=""
                onClick={
                  onMoreOptions
                    ? (event) =>
                        onMoreOptions(
                          event.currentTarget
                            .closest("[data-message-row]")
                            ?.querySelector("[data-message-bubble]")
                            ?.getBoundingClientRect() ??
                            event.currentTarget.getBoundingClientRect()
                        )
                    : undefined
                }
                type="button"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Media albums carry their own rounded frames, so they opt out of
              the colored bubble entirely: no background, border, shadow, or
              padding. Text/post messages keep the tinted bubble. The data
              attribute is the stable anchor for the options pane. */}
          <div
            className={cn(
              "flex max-w-full min-w-0 flex-col items-start",
              entrance === "outgoing" && "msg-bubble-enter-outgoing",
              entrance === "incoming" && "msg-bubble-enter-incoming"
            )}
            data-bubble-media={
              content?.type === "text" && !shared ? undefined : "true"
            }
            ref={entranceRef}
            onAnimationEnd={(event) => {
              if (
                event.target === event.currentTarget &&
                event.animationName.startsWith("msg-bubble-flight")
              ) {
                onEntranceEnd?.();
              }
            }}
          >
            <div
              className={cn(
                "relative max-w-full min-w-0",
                bubbleClass,
                mine && !shared && content?.type === "text" && "pr-8",
                jumpShimmer && "msg-jump-shimmer"
              )}
              data-message-bubble=""
            >
              {quoteBlock}

              {content?.type === "text" && !shared ? (
                <div className="msg-bubble-copy min-w-0">{renderContent()}</div>
              ) : (
                <div className="contents" inert={Boolean(deliveryState)}>
                  {renderContent()}
                </div>
              )}
              {mine ? (
                <MessageDeliveryIndicator
                  state={deliveryState}
                  className={
                    content?.type === "text" && !shared
                      ? "pointer-events-none absolute right-2 bottom-2"
                      : "chip-3d text-foreground pointer-events-none absolute right-1 bottom-1 rounded-full p-0.5"
                  }
                />
              ) : null}

              {/* Text messages place the marker inline next to the timestamp (see
                renderContent); media albums and post cards have no timestamp
                row, so the marker sits just below the content instead. */}
              {content && (shared || content.type !== "text") ? (
                <EditedMarker
                  editedAt={message.editedAt}
                  mine={mine}
                  onColoredBubble={onColoredBubble}
                />
              ) : null}
            </div>
            {message.reactions?.length && onReact ? (
              <div
                aria-label="Message reactions"
                className="relative z-10 -mt-2.5 mr-1 flex max-w-full [scrollbar-width:none] gap-0.5 self-end overflow-x-auto"
              >
                {message.reactions.map((reaction) => (
                  <button
                    aria-label={`${reaction.emoji}, ${reaction.count}${reaction.count === 1 ? " reaction" : " reactions"}${reaction.reactedByMe ? ", remove mine" : ""}`}
                    aria-pressed={reaction.reactedByMe}
                    className={cn(
                      "chip-3d inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-full px-2 text-xs transition-transform duration-150 disabled:opacity-50 motion-safe:active:scale-95",
                      reaction.reactedByMe &&
                        "text-primary ring-primary/40 ring-1"
                    )}
                    key={reaction.emoji}
                    disabled={reactionPending}
                    onClick={() => onReact(reaction.emoji)}
                    type="button"
                  >
                    <span aria-hidden="true">{reaction.emoji}</span>
                    {reaction.count > 1 ? (
                      <span className="tabular-nums">{reaction.count}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        {mine && deliveryState === "failed" ? (
          <button
            aria-label="Retry sending message"
            className="text-destructive inline-flex min-h-8 items-center gap-1.5 self-end rounded-md px-2 text-[10px] [@media(pointer:coarse)]:min-h-11"
            onClick={onRetrySend}
            type="button"
          >
            <RotateCcw aria-hidden="true" className="size-3" />
            Not sent · Retry
          </button>
        ) : null}
      </div>
    </div>
  );
}

function MessageDeliveryIndicator({
  state,
  className,
}: {
  state: MessageBubbleProps["deliveryState"];
  className?: string;
}) {
  let label = "Message sent";
  let icon = <Check aria-hidden="true" className="size-3" />;
  if (state === "sending") {
    label = "Sending message";
    icon = <Clock3 aria-hidden="true" className="size-3" />;
  } else if (state === "failed") {
    label = "Message not sent";
    icon = <RotateCcw aria-hidden="true" className="size-3" />;
  }
  return (
    <span
      aria-label={label}
      className={cn(
        "msg-bubble-delivery inline-flex h-3.5 w-3.5 items-center justify-center align-middle opacity-70",
        className
      )}
    >
      {icon}
    </span>
  );
}

// Centered time pill shown between message groups when the conversation
// pauses. Owned by the thread row so the divider and its spacing live with the
// grouping logic; the bubble stays purely about content.
function BubbleAction({
  ariaLabel,
  className,
  icon,
  onClick,
}: {
  ariaLabel: string;
  className?: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={ariaLabel}
      className={cn(
        "text-muted-foreground hover:bg-muted/60 flex h-6 w-6 items-center justify-center rounded-md transition-colors",
        className
      )}
      onClick={onClick}
      type="button"
    >
      {icon}
    </button>
  );
}

// "Edited" marker with the edit time on hover/focus. Rendered only when the
// message actually carries an editedAt, so unedited bubbles are unchanged.
function EditedMarker({
  editedAt,
  mine,
  onColoredBubble,
}: {
  // Rows fetched over JSON carry ISO strings until revived; the realtime stream
  // revives them to Date. Both are accepted, and formatRelativeDate handles
  // either.
  editedAt: Date | string | null;
  mine: boolean;
  onColoredBubble: boolean;
}) {
  if (!editedAt) {
    return null;
  }
  const relative = formatRelativeDate(editedAt);
  // formatRelativeDate yields "just now" or a compact "5m"/"2h"/"Jan 5"; only
  // the compact forms read naturally with a trailing "ago". An unparseable
  // editedAt renders as "Invalid date", so fall back to the bare marker rather
  // than "Edited Invalid date ago".
  let label = "Edited";
  if (relative === "just now") {
    label = "Edited just now";
  } else if (relative !== "Invalid date") {
    label = `Edited ${relative} ago`;
  }
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            className={cn(
              "cursor-default pl-1.5 text-[10px] italic",
              mine && onColoredBubble
                ? "text-white/70"
                : "text-muted-foreground"
            )}
            type="button"
          >
            edited
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
