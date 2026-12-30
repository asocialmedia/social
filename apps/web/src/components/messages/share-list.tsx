import { Check, ChevronRight, Hash } from "lucide-react";
import type { ReactNode } from "react";

import UserAvatar from "@/components/layouts/user/user-avatar";
import { cn } from "@/lib/utils";

export function ShareList({ children }: { children: ReactNode }) {
  return (
    <div className="surface-3d grid min-w-0 grid-cols-1 gap-0.5 rounded-2xl! p-1">
      {children}
    </div>
  );
}

export function ShareRow({
  title,
  subtitle,
  avatarUrl,
  onSelect,
  disabled,
  selected,
  delivered,
  channel = false,
}: {
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  onSelect: () => void;
  disabled: boolean;
  selected?: boolean;
  delivered?: boolean;
  channel?: boolean;
}) {
  const checked = selected || delivered;
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={`${title} ${subtitle}`}
      aria-label={`${title} ${subtitle}`}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "hover:bg-muted focus-visible:ring-ring flex min-h-[54px] min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 disabled:opacity-60 motion-safe:transition-colors",
        selected && "bg-orange-500/10",
        delivered && "bg-emerald-600/10"
      )}
    >
      {channel ? (
        <span className="bg-muted grid size-9 shrink-0 place-items-center rounded-xl">
          <Hash size={18} />
        </span>
      ) : (
        <UserAvatar size={38} avatarUrl={avatarUrl} seed={subtitle} />
      )}
      <span className="grid min-w-0 flex-1 gap-0.5">
        <strong className="truncate text-sm">{title}</strong>
        <span className="text-muted-foreground truncate text-xs">
          {subtitle}
        </span>
      </span>
      {selected === undefined && !delivered ? (
        <ChevronRight className="text-muted-foreground size-4" />
      ) : (
        <span
          className={cn(
            "border-muted-foreground/60 grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] text-white",
            selected && "border-orange-500 bg-orange-500",
            delivered && "border-emerald-600 bg-emerald-600"
          )}
        >
          {checked && <Check size={13} strokeWidth={3} />}
        </span>
      )}
    </button>
  );
}
