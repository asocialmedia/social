"use client";

import { QUICK_MESSAGE_REACTIONS } from "@asm/messages";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@asm/ui/shadui/dropdown-menu";
import {
  Flag,
  Ban,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Pin,
  Reply,
  Trash2,
} from "lucide-react";
import { useState, useRef } from "react";

import { SafetyDialog } from "@/components/safety-dialog";

interface MessageActionsProps {
  target?: {
    id: string;
    senderId: string;
    sender: {
      username: string;
      displayName: string;
      avatarUrl?: string | null;
    };
  };
  canManage: boolean;
  canSend: boolean;
  isOwn: boolean;
  onBlocked: () => void;
  onCopyLink: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onPin: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onStartThread?: () => void;
  pinned: boolean;
}

export default function CommunityChatMessageActions(
  props: MessageActionsProps
) {
  const blocked = useRef(false);
  const [safety, setSafety] = useState<"report" | "block" | null>(null);
  const replyAfterClose = useRef(false);
  return (
    <fieldset
      aria-label="Message actions"
      className="panel-3d absolute top-2 right-[9px] z-10 flex items-center rounded-full! has-[[data-state=open]]:pointer-events-auto! has-[[data-state=open]]:opacity-100! @min-[28rem]:pointer-fine:pointer-events-none @min-[28rem]:pointer-fine:-top-5 @min-[28rem]:pointer-fine:p-[3px] @min-[28rem]:pointer-fine:opacity-0 @min-[28rem]:pointer-fine:group-focus-within/message:pointer-events-auto @min-[28rem]:pointer-fine:group-focus-within/message:opacity-100 @min-[28rem]:pointer-fine:group-hover/message:pointer-events-auto @min-[28rem]:pointer-fine:group-hover/message:opacity-100"
    >
      {props.canSend ? (
        <div className="hidden items-center @min-[28rem]:pointer-fine:flex">
          {QUICK_MESSAGE_REACTIONS.slice(0, 3).map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="den-action grid size-8 place-items-center rounded-full text-base"
              aria-label={`React ${emoji}`}
              onClick={() => props.onReact(emoji)}
            >
              {emoji}
            </button>
          ))}
          <button
            type="button"
            className="den-action grid size-8 place-items-center rounded-full"
            aria-label="Reply"
            title="Reply"
            onClick={props.onReply}
          >
            <Reply size={16} />
          </button>
        </div>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="More message actions"
            className="den-action grid size-[42px] place-items-center rounded-full @min-[28rem]:pointer-fine:size-8"
          >
            <MoreHorizontal className="size-5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="den-actions max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-52 overflow-y-auto [&_[role=menuitem]]:min-h-11 [&_[role=menuitem]]:rounded-xl"
          onCloseAutoFocus={(event) => {
            if (replyAfterClose.current) {
              event.preventDefault();
              replyAfterClose.current = false;
              props.onReply();
            }
          }}
        >
          {props.canSend ? (
            <>
              <DropdownMenuGroup
                aria-label="React to message"
                className="flex items-center gap-1.5 p-1.5"
              >
                {QUICK_MESSAGE_REACTIONS.map((emoji) => (
                  <DropdownMenuItem
                    aria-label={`React ${emoji}`}
                    className="chip-3d-raised size-11 justify-center rounded-full! p-0 text-xl active:brightness-95"
                    key={emoji}
                    onSelect={() => props.onReact(emoji)}
                  >
                    {emoji}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  replyAfterClose.current = true;
                }}
              >
                <Reply className="mr-2 size-4" />
                Reply
              </DropdownMenuItem>
            </>
          ) : null}
          {props.canSend && props.onStartThread ? (
            <DropdownMenuItem onSelect={props.onStartThread}>
              <MessageCircle className="mr-2 size-4" />
              Start a thread
            </DropdownMenuItem>
          ) : null}
          {props.target && !props.isOwn ? (
            <>
              <DropdownMenuItem onSelect={() => setSafety("report")}>
                <Flag className="mr-2 size-4" />
                Report message
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setSafety("block")}>
                <Ban className="mr-2 size-4" />
                Block account
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuItem onSelect={props.onCopyLink}>
            <Link2 className="mr-2 size-4" />
            Copy message link
          </DropdownMenuItem>
          {props.canManage ? (
            <DropdownMenuItem onSelect={props.onPin}>
              <Pin className="mr-2 size-4" />
              {props.pinned ? "Unpin message" : "Pin message"}
            </DropdownMenuItem>
          ) : null}
          {props.isOwn && props.canSend ? (
            <DropdownMenuItem onSelect={props.onEdit}>
              <Pencil className="mr-2 size-4" />
              Edit message
            </DropdownMenuItem>
          ) : null}
          {props.isOwn || props.canManage ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive"
                onSelect={props.onDelete}
              >
                <Trash2 className="mr-2 size-4" />
                Delete message
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {safety && props.target ? (
        <SafetyDialog
          onBlocked={() => {
            blocked.current = true;
          }}
          block={safety === "block"}
          close={() => {
            setSafety(null);
            if (blocked.current) {
              blocked.current = false;
              props.onBlocked();
            }
          }}
          target={{
            kind: "chat",
            id: props.target.id,
            authorId: props.target.senderId,
            account: props.target.sender,
            label: `Message from @${props.target.sender.username}`,
          }}
        />
      ) : null}
    </fieldset>
  );
}
