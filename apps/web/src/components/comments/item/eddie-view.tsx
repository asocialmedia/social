"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { cn, formatRelativeDate } from "@/lib/utils";

// Indent per nesting level (pl-8). The reply's avatar sits at this offset,
// giving replies room to the right of the parent's rail column.
const LEVEL_PAD = 32;
// The h-10 avatar is 40px tall/wide; its vertical center is 26px (6px pt-1.5 + 20px half).
const AVATAR_CENTER = 26;
// Column of the thread rail: centered in the indent channel (16px from the
// left edge and 16px to the reply avatar edge at LEVEL_PAD = 32).
const RAIL_X = LEVEL_PAD / 2;
// Generous curve radius matching the exact horizontal distance from the rail
// column (16px) to the reply avatar edge (32px), creating a perfect 90-degree
// smooth circular bend (start tangent vertical, end tangent horizontal).
const CURVE_RADIUS = LEVEL_PAD - RAIL_X;

// The last connector ends at the avatar. Other connectors continue to the next sibling.
export function ReplyRail({
  isLast,
  avatarCenter = AVATAR_CENTER,
}: {
  isLast: boolean;
  avatarCenter?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
      style={{
        height: isLast ? avatarCenter + 4 : "100%",
        width: LEVEL_PAD + 4,
      }}
    >
      {isLast ? (
        <path
          d={`M ${RAIL_X} -1 V ${avatarCenter - CURVE_RADIUS} A ${CURVE_RADIUS} ${CURVE_RADIUS} 0 0 0 ${LEVEL_PAD} ${avatarCenter} H ${LEVEL_PAD + 2}`}
          fill="none"
          stroke="hsl(var(--border))"
          strokeWidth="2"
        />
      ) : (
        <>
          <line
            stroke="hsl(var(--border))"
            strokeWidth="2"
            x1={RAIL_X}
            x2={RAIL_X}
            y1="-1"
            y2="100%"
          />
          <path
            d={`M ${RAIL_X} ${avatarCenter - CURVE_RADIUS} A ${CURVE_RADIUS} ${CURVE_RADIUS} 0 0 0 ${LEVEL_PAD} ${avatarCenter} H ${LEVEL_PAD + 2}`}
            fill="none"
            stroke="hsl(var(--border))"
            strokeWidth="2"
          />
        </>
      )}
    </svg>
  );
}

export function EddieView({
  depth,
  isLast,
  avatar,
  author,
  createdAt,
  actions,
  composer,
  replies,
  mastodon = false,
  collapsible = false,
  children,
}: {
  depth: number;
  isLast: boolean;
  avatar: ReactNode;
  author: ReactNode;
  createdAt: Date | string;
  actions?: ReactNode;
  composer?: ReactNode;
  replies?: ReactNode;
  mastodon?: boolean;
  collapsible?: boolean;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const expanded = !collapsible || !collapsed;

  return (
    <div
      className={cn(
        "group/comment relative transition-colors",
        depth > 0 && "pl-8"
      )}
    >
      {depth > 0 && (
        <ReplyRail isLast={isLast} avatarCenter={mastodon ? 34 : 30} />
      )}
      <div
        className={cn(
          "group/comment relative min-w-0 pr-1",
          mastodon ? "py-3.5" : "py-2.5"
        )}
      >
        {(Boolean(composer) || (expanded && Boolean(replies))) && (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute top-6 bottom-0 left-0 overflow-visible"
            style={{ height: "calc(100% - 24px + 2px)", width: RAIL_X + 4 }}
          >
            <line
              stroke="hsl(var(--border))"
              strokeWidth="2"
              x1={RAIL_X}
              x2={RAIL_X}
              y1="0"
              y2="100%"
            />
          </svg>
        )}
        <div className={cn("group/eddie flex", mastodon ? "gap-3" : "gap-2.5")}>
          {avatar}
          <div className="min-w-0 flex-1">
            <div
              className={cn(
                "flex min-w-0 gap-2 text-sm",
                mastodon ? "mb-1.5 items-start" : "items-center",
                collapsible && depth > 2 && "flex-wrap gap-y-0"
              )}
            >
              {author}
              {!mastodon && (
                <span className="text-muted-foreground shrink-0">·</span>
              )}
              <span
                className={cn(
                  "text-muted-foreground shrink-0",
                  mastodon && "text-xs leading-5"
                )}
                suppressHydrationWarning
              >
                {formatRelativeDate(createdAt)}
              </span>
              {actions}
            </div>
            {children}
            {collapsible && replies ? (
              <button
                aria-expanded={expanded}
                className="pill-3d-hover text-muted-foreground hover:text-foreground -ml-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium"
                type="button"
                onClick={() => setCollapsed((value) => !value)}
              >
                <ChevronDown
                  aria-hidden
                  className={cn("size-3.5", !expanded && "-rotate-90")}
                />
                {expanded ? "Collapse replies" : "Expand replies"}
              </button>
            ) : null}
          </div>
        </div>
      </div>
      {composer}
      {expanded && replies}
    </div>
  );
}
