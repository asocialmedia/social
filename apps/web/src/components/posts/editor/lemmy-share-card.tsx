import type { LemmyShare } from "@asm/ui/lib/lemmy-share";
import { Card } from "@asm/ui/shadui/card";
import { X } from "lucide-react";

import { LemmyIcon } from "@/components/communities/lemmy/badge";

export function LemmyShareCard({
  share,
  onRemove,
}: {
  share: LemmyShare;
  onRemove: () => void;
}) {
  return (
    <Card className="flex min-w-0 flex-row items-center gap-3 rounded-xl! p-3">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#25282e]">
        <LemmyIcon className="size-5" />
      </span>
      <div className="text-muted-foreground min-w-0 flex-1 space-y-0.5 text-xs">
        <p className="truncate">Lemmy · {share.community}</p>
        <p className="text-foreground line-clamp-2 text-sm leading-snug font-semibold wrap-anywhere">
          {share.title}
        </p>
        <p className="truncate">{share.author}</p>
      </div>
      <button
        type="button"
        className="pill-3d-hover text-muted-foreground inline-flex size-7 shrink-0 items-center justify-center rounded-full"
        onClick={onRemove}
        aria-label="Remove Lemmy post"
      >
        <X className="size-4" aria-hidden />
      </button>
    </Card>
  );
}
