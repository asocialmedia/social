"use client";

import { ZEPH_STICKERS } from "@asm/media";
import type { ZephSticker } from "@asm/media";
import Image from "next/image";

export function ZephGrid({
  disabled,
  onSelect,
}: {
  disabled: boolean;
  onSelect: (sticker: ZephSticker) => void;
}) {
  return (
    <div className="hide-native-scrollbar grid max-h-[min(36dvh,18rem)] min-h-0 grid-cols-4 gap-1.5 overflow-y-auto overscroll-contain p-1 sm:grid-cols-5">
      {ZEPH_STICKERS.map((sticker) => (
        <button
          aria-label={sticker.name}
          className="hover:bg-muted/70 focus-visible:ring-primary group aspect-square min-w-0 cursor-pointer rounded-xl p-1 transition-colors focus-visible:ring-2 disabled:opacity-50"
          disabled={disabled}
          key={sticker.id}
          onClick={() => onSelect(sticker)}
          type="button"
        >
          <Image
            alt=""
            src={sticker.path}
            width={128}
            height={128}
            unoptimized
            className="size-full object-contain transition-transform group-hover:scale-105 group-active:scale-95"
          />
        </button>
      ))}
    </div>
  );
}
