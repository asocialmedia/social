"use client";

import type { ReactNode } from "react";
import { useId, useRef, useState } from "react";

import { useContentOverflow } from "@/components/home/feedview/use-content-overflow";

export function ExpandableText({
  lines = 5,
  content,
  children,
}: {
  lines?: 4 | 5;
  content: string;
  children: ReactNode;
}) {
  const clamp = lines === 4 ? "line-clamp-4" : "line-clamp-5";
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const overflowing = useContentOverflow(body, expanded, content);

  return (
    <>
      <div
        id={id}
        ref={body}
        className={expanded ? undefined : clamp}
        onFocusCapture={(event) => {
          // Reveal links beyond the preview when tabbing through clipped text.
          if (
            !expanded &&
            overflowing &&
            event.target.getBoundingClientRect().bottom >
              event.currentTarget.getBoundingClientRect().bottom + 1
          ) {
            setExpanded(true);
          }
        }}
      >
        {children}
      </div>
      {overflowing && (
        <button
          type="button"
          aria-controls={id}
          aria-expanded={expanded}
          className="text-primary mt-1 cursor-pointer text-sm font-medium hover:underline"
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((current) => !current);
          }}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </>
  );
}
