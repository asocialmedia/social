"use client";

import type { ShareAuthor } from "@asm/messages";
import { Share2 } from "lucide-react";
import dynamic from "next/dynamic";
import type { MouseEvent } from "react";
import { useState } from "react";

import { cn } from "@/lib/utils";

const ShareDialog = dynamic(() => import("./share-dialog"));

export interface ShareButtonProps {
  className?: string;
  defaultTab?: "social" | "link" | "qr" | "messages";
  description?: string;
  dialogDescription?: string;
  dialogTitle?: string;
  // The trigger sizes itself (h-7 w-7, sm:h-7.5) and its icon with it. A caller
  // that renders a larger touch target - the gust rail, the media viewer - must
  // be able to scale the glyph to match, otherwise the icon looks undersized
  // inside its own button. The same caveat applies to `className`: because the
  // component sets a `sm:` size, an override needs the `!` modifier to win.
  iconClassName?: string;
  author?: ShareAuthor;
  postId?: string;
  externalPost?: boolean;
  shareUrl?: string;
  thumbnail?: string;
  triggerVariant?: "standalone" | "embedded";
  title?: string;
}

export default function ShareButton({
  className,
  iconClassName,
  triggerVariant = "standalone",
  ...props
}: ShareButtonProps) {
  const [opened, setOpened] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const handleOpen = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!isOpen) {
      setOpened((count) => count + 1);
      setIsOpen(true);
    }
  };

  return (
    <>
      <button
        aria-label="Share"
        className={cn(
          "group inline-flex h-7 w-7 items-center justify-center rounded-full border-0 p-0 active:translate-y-px sm:h-7.5 sm:w-7.5",
          triggerVariant === "embedded"
            ? "focus-visible:outline-ring text-inherit focus-visible:outline-2 focus-visible:outline-offset-2"
            : "pill-3d-hover text-muted-foreground",
          className
        )}
        onClick={handleOpen}
        type="button"
      >
        <Share2 className={cn("size-4 sm:size-4.5", iconClassName)} />
      </button>

      {opened > 0 ? (
        <ShareDialog
          key={opened}
          {...props}
          isOpen={isOpen}
          onOpenChange={setIsOpen}
        />
      ) : null}
    </>
  );
}
