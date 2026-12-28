import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const buttonStyle = {
  Bluesky: "btn-3d-bluesky",
  Mastodon: "btn-3d-mastodon",
  Lemmy: "btn-3d-lemmy",
};

export function ExternalVisitButton({
  href,
  provider,
  icon,
}: {
  href: string;
  provider: keyof typeof buttonStyle;
  icon: ReactNode;
}) {
  return (
    <a
      className={cn(
        buttonStyle[provider],
        "inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-[13px] whitespace-nowrap sm:text-sm"
      )}
      href={href}
      rel={
        provider === "Lemmy"
          ? "noopener noreferrer nofollow ugc"
          : "noopener noreferrer"
      }
      target="_blank"
    >
      {icon}
      Visit on {provider}
    </a>
  );
}
