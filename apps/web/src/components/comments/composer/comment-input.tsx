"use client";

import {
  countWords,
  MAX_COMMENT_CHARS,
  MAX_COMMENT_WORDS,
} from "@asm/auth/validation";
import { replyRestriction } from "@asm/config/post-controls";
import type { CommentData, PostData, UserData } from "@asm/db";
import { Button } from "@asm/ui/shadui/button";
import { useQuery } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import {
  Loader2,
  Sticker,
  Clapperboard,
  ImagePlus,
  SendHorizonal,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import type React from "react";
import { useCallback, useRef, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { ZephGrid } from "@/components/comments/composer/zeph-grid";
import UserAvatar from "@/components/layouts/user/user-avatar";
import LinkEmbedComposer from "@/components/posts/editor/link-embed-composer";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import kyInstance from "@/lib/ky";
import { cn } from "@/lib/utils";

import KlipyGifPicker from "./klipy-gif-picker";
import type { KlipyGif } from "./klipy-gif-picker";
import { useCommentSender } from "./use-comment-sender";

const InlineRichEditor = dynamic(
  async () => {
    const editorModule =
      await import("@/components/posts/editor/inline-rich-editor");
    return editorModule.InlineRichEditor;
  },
  {
    loading: () => (
      <div
        aria-hidden="true"
        className="bg-muted/20 h-10 w-full animate-pulse rounded-xl"
      />
    ),
  }
);

const SEND_BTN_SHADOW =
  "shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25),inset_0_1.5px_2px_rgba(255,255,255,0.5),0_0_0_1px_rgba(170,60,0,0.95),0_1px_1px_rgba(255,255,255,0.4),0_3px_5px_rgba(0,0,0,0.12)]";

interface CommentInputProps {
  controller?: {
    pending: boolean;
    submit: (content: string) => Promise<boolean>;
    maxLength: number;
  };
  applyCreated: (comment: CommentData) => void;
  autoFocus?: boolean;
  className?: string;
  // Hides the top-level composer on small screens when a floating mobile
  // editor is already pinned to the bottom (e.g. the post detail page).
  hideOnMobile?: boolean;
  onCancel?: () => void;
  onSubmitted?: () => void;
  parentId?: string;
  placeholder?: string;
  post: PostData | { id: string };
  reels?: boolean;
  replyingTo?: {
    commentId?: string;
    content?: string;
    username: string;
  } | null;
  submitLabel?: string;
}

export default function CommentInput({
  applyCreated,
  autoFocus = false,
  className,
  hideOnMobile = false,
  onCancel,
  onSubmitted,
  parentId,
  placeholder = "Add your Eddie to the flow...",
  post,
  reels = false,
  replyingTo,
  submitLabel,
  controller,
}: CommentInputProps) {
  const { user } = useSession();
  const { goToLogin } = useRequireAuth();
  const [dismissedEmbedUrls, setDismissedEmbedUrls] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<Editor | null>(null);

  const sender = useCommentSender({
    postId: post.id,
    viewerId: user?.id ?? "",
    applyCreated,
    replyingTo,
    parentId,
  });
  const {
    attachments,
    isUploading,
    startGif,
    startSticker,
    startUpload,
    removeAttachment,
    input,
    setInput,
  } = sender;
  const pending = controller?.pending ?? sender.pending;
  const maxChars = controller?.maxLength ?? MAX_COMMENT_CHARS;

  const { data: userData } = useQuery({
    enabled: Boolean(user),
    queryFn: () => kyInstance.get(`/api/users/${user?.id}`).json<UserData>(),
    queryKey: ["user", user?.id],
    staleTime: 1000 * 60 * 5,
  });

  const wordCount = countWords(input);
  const isLengthExceeded =
    wordCount > MAX_COMMENT_WORDS || input.length > maxChars;
  const isNearLengthLimit =
    wordCount >= MAX_COMMENT_WORDS * 0.8 || input.length >= maxChars * 0.8;

  const canSubmit =
    (input.trim().length > 0 || attachments.length > 0) &&
    !isLengthExceeded &&
    !pending;

  async function onSubmit(e?: React.FormEvent) {
    e?.preventDefault();

    if (!user) {
      goToLogin();
      return;
    }

    if (!canSubmit || pending) {
      return;
    }

    if (controller) {
      if (await controller.submit(input.trim())) {
        sender.clear();
        editorRef.current?.commands.clearContent();
        onSubmitted?.();
      }
      return;
    }
    if (!("content" in post)) {
      return;
    }
    if (await sender.send(post)) {
      setDismissedEmbedUrls([]);
      onSubmitted?.();
    }
  }

  const handleFilesSelected = useCallback(
    (files: FileList | null) => {
      if (files) {
        void startUpload([...files]);
      }
    },
    [startUpload]
  );

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      handleFilesSelected(e.target.files);
      e.target.value = "";
    },
    [handleFilesSelected]
  );

  const [picker, setPicker] = useState<"gif" | "sticker" | null>(null);
  const gifPickerOpen = picker === "gif";

  const handleGifSelect = (gif: KlipyGif) => {
    setPicker(null);

    startGif(gif);
  };

  const restriction =
    "userId" in post ? replyRestriction(post, user?.id) : null;
  if (restriction) {
    return <p className="text-muted-foreground py-3 text-sm">{restriction}</p>;
  }
  if (sender.pending) {
    return (
      <output
        className={cn(
          "text-muted-foreground py-2 text-sm",
          hideOnMobile && "hidden lg:block"
        )}
      >
        Sending Eddie…
      </output>
    );
  }

  if (!user) {
    // Guests read eddies but can't post: show a login CTA instead of the composer.
    return (
      <div className="sidebar-subcard my-3 flex items-center justify-between gap-2 rounded-xl px-3 py-2.5">
        <p className="text-muted-foreground text-sm">
          Log in to join the conversation
        </p>
        <Button
          asChild
          className="btn-3d-gray h-8 shrink-0 rounded-full px-4 text-xs!"
          variant="ghost"
        >
          <Link href="/login">Log in</Link>
        </Button>
      </div>
    );
  }

  return (
    <form
      className={cn(
        "my-3 w-full",
        hideOnMobile && "hidden lg:block",
        className
      )}
      onSubmit={onSubmit}
    >
      <div className="flex w-full items-start gap-2.5">
        <UserAvatar
          avatarUrl={userData?.avatarUrl || user?.image}
          className="h-10 w-10 shrink-0"
        />
        <div className="relative min-w-0 flex-1">
          {replyingTo && (
            <div className="mb-1 flex items-center justify-between gap-2">
              <p className="text-muted-foreground text-xs">
                Replying to{" "}
                <span className="text-primary font-medium">
                  @{replyingTo.username}
                </span>
              </p>
              {onCancel && (
                <button
                  className="btn-3d-gray inline-flex h-6.5 shrink-0 cursor-pointer items-center justify-center rounded-full px-2.5 text-[11px]! font-medium"
                  onClick={onCancel}
                  type="button"
                >
                  Cancel
                </button>
              )}
            </div>
          )}
          <div
            className={cn(
              "flex min-w-0 flex-col transition-all",
              reels
                ? "reels-input rounded-2xl! py-1.5 pr-2 pl-3 focus-within:shadow-[0_0_0_3px_rgba(255,149,0,0.18)]"
                : "premium-input rounded-2xl py-1.5 pr-2 pl-3",
              attachments.length > 0 && "gap-2"
            )}
          >
            <InlineRichEditor
              autoFocus={autoFocus}
              editorClassName="max-h-40 min-h-6 w-full overflow-y-auto py-2 text-sm leading-relaxed"
              editorRef={editorRef}
              key={sender.scope}
              initialContent={input}
              onChange={setInput}
              onSubmit={onSubmit}
              placeholder={placeholder}
            />
            <input
              accept="image/*,.png,.jpg,.jpeg,.gif,.webp"
              aria-label="Add image or GIF attachment"
              className="sr-only"
              onChange={handleFileInputChange}
              ref={fileInputRef}
              type="file"
            />
            {attachments.length === 0 ? (
              <div className="flex shrink-0 items-center gap-1.5">
                {isNearLengthLimit ? (
                  <span
                    className={cn(
                      "text-[11px] font-medium tabular-nums",
                      isLengthExceeded
                        ? "text-destructive"
                        : "text-muted-foreground"
                    )}
                  >
                    {wordCount}/{MAX_COMMENT_WORDS}w · {input.length}/{maxChars}
                    c
                  </span>
                ) : null}
                <div className="ml-auto flex items-center gap-1.5">
                  {controller ? null : (
                    <>
                      <button
                        aria-label="Add image or GIF"
                        className={cn(
                          "pill-3d-hover group text-muted-foreground inline-flex h-8 items-center justify-center rounded-full border-0 px-2 text-sm font-medium active:translate-y-px",
                          (isUploading || pending) && "opacity-50"
                        )}
                        disabled={isUploading || pending}
                        onClick={() => fileInputRef.current?.click()}
                        type="button"
                      >
                        <span className="flex items-center gap-1.5">
                          <ImagePlus className="size-4" />
                          <span className="max-w-0 overflow-hidden text-xs font-medium whitespace-nowrap transition-all duration-200 ease-in-out group-hover:max-w-32">
                            Image
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="Add a Zeph sticker"
                        aria-expanded={picker === "sticker"}
                        className={cn(
                          "text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-full disabled:opacity-50",
                          picker === "sticker"
                            ? "btn-3d-surface text-primary"
                            : "pill-3d-hover"
                        )}
                        disabled={isUploading || pending}
                        onClick={() =>
                          setPicker(picker === "sticker" ? null : "sticker")
                        }
                      >
                        <Sticker className="size-4" />
                      </button>
                      <button
                        aria-label="Search and add a GIF"
                        className={cn(
                          "pill-3d-hover group text-muted-foreground inline-flex h-8 items-center justify-center rounded-full border-0 px-2 text-sm font-medium active:translate-y-px",
                          gifPickerOpen &&
                            "bg-linear-to-b from-[#7c5cff] to-[#5a3ae0] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25),inset_0_1.5px_2px_rgba(255,255,255,0.5),0_0_0_1px_rgba(70,40,170,0.95),0_1px_1px_rgba(255,255,255,0.4),0_3px_5px_rgba(0,0,0,0.12)]",
                          (isUploading || pending) && "opacity-50"
                        )}
                        disabled={isUploading || pending}
                        onClick={() => setPicker(gifPickerOpen ? null : "gif")}
                        type="button"
                      >
                        <span className="flex items-center gap-1.5">
                          <Clapperboard className="size-4" />
                          <span
                            className={cn(
                              "max-w-0 overflow-hidden text-xs font-medium whitespace-nowrap transition-all duration-200 ease-in-out",
                              gifPickerOpen
                                ? "max-w-32"
                                : "group-hover:max-w-32"
                            )}
                          >
                            GIFs
                          </span>
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    aria-label={submitLabel ?? "Send eddie"}
                    className={cn(
                      "flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] px-4 text-sm font-semibold text-white transition-all duration-200 hover:brightness-110 active:translate-y-px",
                      SEND_BTN_SHADOW,
                      (!canSubmit || pending) && "opacity-50"
                    )}
                    disabled={!canSubmit || pending}
                    type="submit"
                  >
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <>
                        <span>Send</span>
                        <SendHorizonal className="size-4" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : null}

            {attachments.length > 0 ? (
              <>
                <div className="w-full pt-1">
                  {attachments.map((attachment) => (
                    <div
                      className={cn(
                        "group relative overflow-hidden rounded-xl border border-black/10 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.3),0_1px_3px_rgba(0,0,0,0.1)] dark:border-white/15 dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1),0_2px_6px_rgba(0,0,0,0.3)]",
                        attachment.gif || attachment.file?.type === "image/gif"
                          ? "flex h-36 w-auto max-w-xs items-center justify-center sm:h-44 sm:max-w-sm"
                          : "h-24 w-24"
                      )}
                      key={attachment.objectUrl}
                    >
                      <Image
                        alt="Attachment preview"
                        className={cn(
                          "h-full w-full",
                          attachment.gif ||
                            attachment.file?.type === "image/gif"
                            ? "object-contain"
                            : "object-cover"
                        )}
                        fill
                        unoptimized
                        src={attachment.objectUrl}
                      />
                      <div className="pointer-events-none absolute inset-0 rounded-xl shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25),inset_0_1px_2px_rgba(255,255,255,0.3)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1),inset_0_1px_2px_rgba(255,255,255,0.06)]" />
                      {!attachment.isUploading && !attachment.mediaId ? (
                        <span
                          className="absolute inset-x-0 bottom-0 bg-black/70 p-1 text-center text-xs text-white"
                          role="alert"
                        >
                          Send to retry
                        </span>
                      ) : null}
                      {attachment.isUploading ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/50 backdrop-blur-xs">
                          <Loader2 className="size-5 animate-spin text-white" />
                        </div>
                      ) : (
                        <button
                          aria-label="Remove attachment"
                          className="absolute top-1.5 right-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white shadow-[0_1px_3px_rgba(0,0,0,0.4),inset_0_0_0_1px_rgba(255,255,255,0.25)] transition-all hover:scale-105 hover:bg-black/90"
                          onClick={() => removeAttachment(attachment.objectUrl)}
                          type="button"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between pt-1">
                  <div>
                    {isNearLengthLimit ? (
                      <span
                        className={cn(
                          "text-[11px] font-medium tabular-nums",
                          isLengthExceeded
                            ? "text-destructive"
                            : "text-muted-foreground"
                        )}
                      >
                        {wordCount}/{MAX_COMMENT_WORDS} words · {input.length}/
                        {maxChars} chars
                      </span>
                    ) : null}
                  </div>
                  <button
                    aria-label={submitLabel ?? "Send eddie"}
                    className={cn(
                      "flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-linear-to-b from-[#ff9500] to-[#e65500] px-4 text-sm font-semibold text-white transition-all duration-200 hover:brightness-110 active:translate-y-px",
                      SEND_BTN_SHADOW,
                      (!canSubmit || pending) && "opacity-50"
                    )}
                    disabled={!canSubmit || pending}
                    type="submit"
                  >
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <>
                        <span>Send</span>
                        <SendHorizonal className="size-4" />
                      </>
                    )}
                  </button>
                </div>
              </>
            ) : null}
            {picker && attachments.length === 0 ? (
              <div className="border-border/60 mt-2 w-full border-t pt-2">
                {gifPickerOpen ? (
                  <KlipyGifPicker
                    disabled={isUploading}
                    onSelect={handleGifSelect}
                  />
                ) : (
                  <ZephGrid
                    disabled={isUploading || pending}
                    onSelect={(sticker) => {
                      setPicker(null);
                      startSticker(sticker);
                    }}
                  />
                )}
              </div>
            ) : null}
          </div>

          <LinkEmbedComposer
            content={input}
            dismissedUrls={new Set<string>(dismissedEmbedUrls)}
            onDismiss={(url) =>
              setDismissedEmbedUrls((prev) =>
                prev.includes(url) ? prev : [...prev, url]
              )
            }
          />
        </div>
      </div>
    </form>
  );
}
