"use client";
import Image from "next/image";
import { useState } from "react";
import type React from "react";

import { cn } from "@/lib/utils";
import { getSecureImageUrl } from "@/lib/utils/image-url";

export function DetailsBanner({
  group,
  avatarUrl,
  bannerUrl,
}: {
  group?: boolean;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
}) {
  const [bannerFailed, setBannerFailed] = useState(false);
  let banner: React.ReactNode;
  if (group) {
    banner = (
      <div className="absolute inset-0 bg-linear-to-br from-[#ff9500] via-[#e65500] to-[#8b2f00] opacity-80" />
    );
  } else if (bannerUrl && !bannerFailed) {
    banner = (
      <Image
        alt=""
        className="object-cover"
        fill
        onError={() => setBannerFailed(true)}
        sizes="(max-width: 1024px) 100vw, 320px"
        src={getSecureImageUrl(bannerUrl)}
        unoptimized
      />
    );
  } else if (avatarUrl) {
    // Their own avatar, blurred past recognition into an ambient color field.
    // A light blur keeps the mascot readable and renders it twice, misaligned --
    // once sharp in the frame and once sliced across the banner -- which is the
    // "cutting" this header had before. The scale pushes the blur's softened
    // edges out of the crop so no light band survives at the banner's edge.
    banner = (
      <Image
        alt=""
        className="object-cover"
        fill
        sizes="(max-width: 1024px) 100vw, 320px"
        src={getSecureImageUrl(avatarUrl)}
        style={{
          filter: "blur(28px) brightness(0.6) saturate(1.15)",
          transform: "scale(1.75)",
        }}
        unoptimized
      />
    );
  } else {
    banner = (
      <div className="absolute inset-0 bg-linear-to-br from-[#ff9500] via-[#e65500] to-[#8b2f00] opacity-80" />
    );
  }

  return (
    <div className="bg-muted/20 relative h-24 overflow-hidden">
      {banner}
      <div className="absolute inset-0 bg-linear-to-t from-[hsl(var(--background))] to-transparent" />
    </div>
  );
}
export function RowIcon({
  icon,
  tone,
}: {
  icon: React.ReactNode;
  tone?: "destructive";
}) {
  return (
    <span
      className={cn(
        "chip-3d flex size-8 shrink-0 items-center justify-center rounded-lg",
        tone === "destructive" && "text-destructive"
      )}
    >
      {icon}
    </span>
  );
}
