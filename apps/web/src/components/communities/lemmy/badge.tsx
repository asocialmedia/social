import { lemmyIconPath } from "@asm/ui/lib/lemmy-icon";
import { Badge } from "@asm/ui/shadui/badge";

import { cn } from "@/lib/utils";

export function LemmyIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="white"
      fillRule="evenodd"
    >
      <path d={lemmyIconPath} />
    </svg>
  );
}

export function LemmyBadge({
  className,
  mature = false,
}: {
  className?: string;
  mature?: boolean;
}) {
  return (
    <Badge
      className={cn(
        "gap-1.5 bg-zinc-900 px-2 py-1 leading-none text-white",
        className
      )}
      variant="outline"
    >
      <LemmyIcon className="size-[18px]" />
      Lemmy{mature ? " · 18+" : ""}
    </Badge>
  );
}
