import { Hash } from "lucide-react";

import UserAvatar from "@/components/layouts/user/user-avatar";

export function ShareTile({
  title,
  subtitle,
  avatarUrl,
  onSelect,
  disabled,
  channel = false,
}: {
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  onSelect: () => void;
  disabled: boolean;
  channel?: boolean;
}) {
  return (
    <button
      type="button"
      title={`${title} ${subtitle}`}
      aria-label={`${title} ${subtitle}`}
      disabled={disabled}
      onClick={onSelect}
      className="surface-3d flex min-w-0 flex-col items-center gap-1 rounded-2xl! px-1 py-3 text-center motion-safe:transition-transform motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-95"
    >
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
