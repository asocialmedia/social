"use client";

import { useCommunityImage } from "@asm/ui/hooks/use-community-image";
import Image from "next/image";

import { cn } from "@/lib/utils";
import { getDefaultAvatar } from "@/lib/utils/image-url";

interface CommunityAvatarProps {
  accentColor: string;
  avatarUrl?: string | null;
  className?: string;
  name: string;
  priority?: boolean;
  size?: number;
  slug: string;
}

// Community marks use the app’s rounded shape without an accent border.
export default function CommunityAvatar({
  avatarUrl,
  className,
  name,
  priority = false,
  size = 48,
  slug,
}: CommunityAvatarProps) {
  const avatar = useCommunityImage(avatarUrl);
  const hasAvatar =
    !avatar.failed &&
    typeof avatarUrl === "string" &&
    avatarUrl.trim().length > 0;
  if (
    !hasAvatar &&
    (avatarUrl?.startsWith("/api/media/lemmy?") || slug.startsWith("https://"))
  ) {
    return (
      <span
        className={cn(
          "bg-muted text-foreground inline-flex aspect-square shrink-0 items-center justify-center rounded-xl font-bold",
          className
        )}
        style={{ width: className ? undefined : size }}
      >
        <span aria-hidden>{[...name.trim()][0]?.toUpperCase() || "!"}</span>
        <span className="sr-only">{name} community</span>
      </span>
    );
  }
  const resolvedSrc = hasAvatar ? avatarUrl : getDefaultAvatar(slug);
  const isProxy = resolvedSrc.startsWith("/api/");

  return (
    <Image
      alt={`${name} community`}
      className={cn(
        "aspect-square h-fit flex-none rounded-xl",
        "bg-gradient-to-b from-[hsl(var(--muted))] to-[hsl(var(--background-alt))]",
        "object-cover",
        className
      )}
      height={size}
      onError={hasAvatar ? avatar.handleError : undefined}
      priority={priority}
      sizes="96px"
      src={resolvedSrc}
      unoptimized={isProxy}
      width={size}
    />
  );
}
