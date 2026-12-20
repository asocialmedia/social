import { Hash, Check } from "lucide-react";

import UserAvatar from "@/components/layouts/user/user-avatar";

export function ShareTile({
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
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={`${title} ${subtitle}`}
      aria-label={`${title} ${subtitle}`}
      disabled={disabled}
      onClick={onSelect}
      className="surface-3d relative flex min-w-0 flex-col items-center gap-1 rounded-2xl! px-1 py-3 text-center hover:brightness-110 disabled:opacity-60 aria-pressed:ring-2 aria-pressed:ring-orange-500 motion-safe:transition-transform motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-95"
    >
      {selected || delivered ? (
        <span
          className={`motion-safe:animate-in motion-safe:zoom-in absolute top-1 right-1 z-10 rounded-full p-1 text-white shadow-sm ${delivered ? "bg-emerald-600" : "bg-orange-500"}`}
        >
          <Check size={14} strokeWidth={3} />
        </span>
      ) : null}
      {channel ? (
        <Hash size={28} className="my-1.5" />
      ) : (
        <UserAvatar size={46} avatarUrl={avatarUrl} seed={subtitle} />
      )}
      <strong
        className={
          channel
            ? "line-clamp-2 text-sm wrap-anywhere"
            : "w-full truncate text-sm"
        }
      >
        {title}
      </strong>
      {channel ? null : (
        <span className="text-muted-foreground w-full truncate text-xs">
          {subtitle}
        </span>
      )}
    </button>
  );
}
