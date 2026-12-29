"use client";
import { ArrowLeft, Search } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { isValidElement } from "react";
import type { ReactElement } from "react";

import { useSpotlight } from "@/components/search/spotlight-provider";
import { useGoBack } from "@/hooks/use-go-back";

export function FeedPageHeader({
  icon: Icon,
  action,
  fallbackHref,
  title,
}: {
  icon: LucideIcon | ReactElement;
  action?: ReactElement;
  fallbackHref?: string;
  title: string;
}) {
  const goBack = useGoBack(fallbackHref);
  const { openSpotlight } = useSpotlight();
  return (
    <header
      className={`grid items-center gap-2 px-4 pb-2 ${action ? "grid-cols-[1fr_minmax(0,auto)_1fr]" : "grid-cols-[2.5rem_1fr_2.5rem]"}`}
    >
      <button
        type="button"
        aria-label="Back"
        onClick={goBack}
        className="icon-btn-3d inline-flex size-10 items-center justify-center rounded-full active:scale-95 motion-safe:transition-transform"
      >
        <ArrowLeft className="size-5" aria-hidden />
      </button>
      <h1 className="flex min-w-0 items-center justify-center gap-2 text-xl font-semibold">
        {isValidElement(Icon) ? (
          Icon
        ) : (
          <Icon aria-hidden className="size-5 fill-current text-orange-500" />
        )}
        <span className="min-w-0 truncate">{title}</span>
      </h1>
      <div className="flex items-center justify-end gap-2 [&>button]:size-10 [&>button>svg]:size-5">
        <button
          type="button"
          aria-label="Search asocialmedia"
          onClick={() => openSpotlight()}
          className="icon-btn-3d inline-flex size-10 items-center justify-center rounded-full active:scale-95 motion-safe:transition-transform md:hidden"
        >
          <Search className="size-5" aria-hidden />
        </button>
        {action}
      </div>
    </header>
  );
}
