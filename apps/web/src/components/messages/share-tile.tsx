import { Hash, MessageCircle } from "lucide-react";

import UserAvatar from "@/components/layouts/user/user-avatar";

export function ShareTile({
  title,
  subtitle,
  avatarUrl,
  onSelect,
  disabled,
  person = false,
  channel = false,
}: {
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  onSelect: () => void;
  disabled: boolean;
  person?: boolean;
  channel?: boolean;
}) {
  if (person) {
    return (
      <button
        type="button"
        title={`${title} ${subtitle}`}
        aria-label={`${title} ${subtitle}`}
        disabled={disabled}
        onClick={onSelect}
        className="group hover:bg-muted/60 focus-visible:ring-ring flex min-w-0 flex-col items-center rounded-2xl py-2 focus-visible:ring-2 motion-safe:transition-colors"
      >
        <span className="relative mb-2 motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5 motion-safe:group-active:scale-95">
          <UserAvatar size={62} avatarUrl={avatarUrl} seed={subtitle} />
          <span className="chip-3d absolute -right-1 -bottom-1 grid size-6 place-items-center rounded-full!">
            <MessageCircle
              aria-hidden
              size={15}
              className="fill-orange-500 text-orange-500"
            />
          </span>
        </span>
        <strong className="w-full truncate text-sm font-semibold">
          {title}
        </strong>
        <span className="text-muted-foreground w-full truncate text-xs">
          {subtitle}
        </span>
      </button>
    );
  }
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
