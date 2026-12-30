import { Bookmark } from "lucide-react";

import { cn } from "@/lib/utils";

export function BookmarkToggle({
  saved,
  disabled,
  onClick,
  className,
  iconClassName,
}: {
  saved: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  iconClassName?: string;
}) {
  return (
    <button
      disabled={disabled}
      aria-pressed={saved}
      aria-label={saved ? "Remove bookmark" : "Bookmark post"}
      className={cn(
        "group text-muted-foreground inline-flex h-7 w-7 items-center justify-center rounded-full border-0 p-0 transition-all duration-200 ease-out outline-none active:translate-y-px sm:h-7.5 sm:w-7.5",
        !saved && "pill-3d-hover",
        saved &&
          "bg-gradient-to-b from-[#fbbf24] to-[#d97706] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.25),inset_0_1.5px_2px_rgba(255,255,255,0.5),0_0_0_1px_rgba(150,90,0,0.95),0_1px_1px_rgba(255,255,255,0.4),0_3px_5px_rgba(0,0,0,0.12)]",
        className
      )}
      onClick={onClick}
      type="button"
    >
      <Bookmark
        className={cn(
          "size-4 transition-colors sm:size-4.5",
          saved && "fill-white text-white",
          iconClassName
        )}
      />
    </button>
  );
}
