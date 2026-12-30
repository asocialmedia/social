import { Button } from "@asm/ui/shadui/button";
import { Globe, RotateCw } from "lucide-react";

import { MastodonIcon } from "./mastodon-icon";

export function MastodonRepliesHeader({
  count,
  onRetry,
}: {
  count: number;
  onRetry?: () => void;
}) {
  if (!count && !onRetry) {
    return null;
  }
  return (
    <div className="border-border/60 flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-1 pb-2.5">
      <span aria-hidden className="[&_svg]:size-5">
        <MastodonIcon />
      </span>
      <h3 className="text-sm font-semibold">
        Mastodon {count === 1 ? "reply" : "replies"}
      </h3>
      <span className="chip-3d min-w-6 rounded-full px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums">
        {count}
      </span>
      <span className="text-muted-foreground ml-auto inline-flex items-center gap-1 text-xs">
        <Globe className="size-3.5" aria-hidden />
        Public
      </span>
      {onRetry ? (
        <div className="basis-full">
          <Button
            className="h-7 gap-1 px-0 text-xs"
            variant="link"
            size="sm"
            onClick={onRetry}
          >
            <RotateCw className="size-3.5" aria-hidden /> Retry missing replies
          </Button>
        </div>
      ) : null}
    </div>
  );
}
