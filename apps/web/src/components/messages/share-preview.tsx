"use client";

import { shareExcerpt } from "@asm/messages";
import type { ShareAuthor } from "@asm/messages";
import { shareHost } from "@asm/ui/lib/share-preview";
import { Link2 } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import UserAvatar from "@/components/layouts/user/user-avatar";
import { ExternalSourceIcon } from "@/components/protocols/mastodon-icon";

export function SharePreview({
  author,
  preview,
  thumbnail,
  url,
}: {
  author?: ShareAuthor;
  preview: string;
  thumbnail?: string | null;
  url: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const host = shareHost(url);
  return (
    <article className="surface-3d text-foreground flex min-w-0 items-center gap-3 rounded-2xl! p-3">
      <div className="grid min-w-0 flex-1 gap-1.5">
        {author ? (
          <div className="flex min-w-0 items-center gap-1.5 text-xs">
            <UserAvatar
              size={24}
              avatarUrl={author.avatarUrl}
              seed={author.handle}
            />
            <strong className="max-w-[48%] truncate text-[13px]">
              {author.name}
            </strong>
            {author.handle ? (
              <span className="text-muted-foreground min-w-0 flex-1 truncate">
                @{author.handle}
              </span>
            ) : null}
            {author.network === "ASM" ? (
              <span className="chip-3d ml-auto px-1.5 py-0.5 text-[10px] font-semibold">
                ASM
              </span>
            ) : (
              <span className="ml-auto inline-flex shrink-0">
                <ExternalSourceIcon
                  source={
                    author.network === "Mastodon" ? "mastodon" : "bluesky"
                  }
                />
                <span className="sr-only">{author.network}</span>
              </span>
            )}
          </div>
        ) : null}
        {!author && host ? (
          <div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
            <Link2 className="text-primary size-3.5 shrink-0" />
            <span className="truncate">{host}</span>
          </div>
        ) : null}
        <p className="line-clamp-2 text-[13px] leading-[18px] wrap-anywhere">
          {shareExcerpt(preview)}
        </p>
      </div>
      {thumbnail &&
      thumbnail !== failed &&
      !thumbnail.endsWith("/opengraph-image") ? (
        <Image
          alt=""
          width={64}
          height={64}
          className="size-16 shrink-0 rounded-xl object-cover"
          unoptimized
          onError={() => setFailed(thumbnail)}
          src={thumbnail}
        />
      ) : null}
    </article>
  );
}
