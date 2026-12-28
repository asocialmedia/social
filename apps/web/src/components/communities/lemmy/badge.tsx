import { lemmyIconPath } from "@asm/ui/lib/lemmy-icon";
import { Badge } from "@asm/ui/shadui/badge";

import { cn } from "@/lib/utils";

export function LemmyIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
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
      className={cn("bg-muted gap-1.5 px-2 py-1 leading-none", className)}
      variant="outline"
    >
      <LemmyIcon className="text-primary size-4" />
      Lemmy{mature ? " · 18+" : ""}
    </Badge>
  );
}
