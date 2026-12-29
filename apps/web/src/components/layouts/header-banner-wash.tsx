"use client";
import Image from "next/image";
import { useState } from "react";

import { cn } from "@/lib/utils";
import { getSecureImageUrl } from "@/lib/utils/image-url";

export function HeaderBannerWash({
  bannerUrl,
  className,
}: {
  bannerUrl?: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!bannerUrl || failed) {
    return null;
  }
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden",
        className
      )}
    >
      <div className="absolute inset-0">
        <Image
          alt=""
          className="scale-105 object-cover object-left-top blur-[2px]"
          fill
          onError={() => setFailed(true)}
          sizes="(max-width: 768px) 100vw, 420px"
          src={getSecureImageUrl(bannerUrl)}
          unoptimized
        />
      </div>
      {/* Right-to-left: panel surface on the right where the text sits, image
          pinned to the top-left corner by the bottom-up wash. */}
      <div className="absolute inset-0 bg-linear-to-l from-[hsl(var(--background-alt))] via-[hsl(var(--background-alt)/0.8)] to-transparent" />
      {/* Bottom-up wash: stacking it over the right-to-left gradient
          pins the visible image to the top-left corner alone. */}
      <div className="absolute inset-0 bg-gradient-to-t from-[hsl(var(--background-alt))] via-[hsl(var(--background-alt)/0.55)] to-transparent" />
      {/* A short fade at the very bottom so the band dissolves rather than
          ending on the image's own crop line. */}
      <div className="absolute inset-x-0 bottom-0 h-2 bg-gradient-to-b from-transparent to-[hsl(var(--background-alt))]" />
    </div>
  );
}
