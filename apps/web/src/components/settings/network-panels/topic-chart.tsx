"use client";
import { topicChartRows } from "@asm/ui/lib/topic-chart";
import { useState } from "react";

export function TopicChart({
  topics,
  strengths,
  related = false,
}: {
  topics: string[];
  strengths?: number[];
  related?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = topicChartRows(topics, strengths);
  const scored = rows[0]?.strength !== undefined;
  return (
    <div className="space-y-3">
      <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
        <span>
          {scored
            ? "Relative strength · strongest topic = 100"
            : "Ranked by strength"}
        </span>
        {rows.length > 6 ? (
          <button
            type="button"
            className="btn-3d-surface shrink-0 rounded-full px-3 py-1.5 text-xs font-medium"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show less" : `All ${rows.length} topics`}
          </button>
        ) : null}
      </div>
      <ol className="grid gap-2.5">
        {(expanded ? rows : rows.slice(0, 6)).map(
          ({ topic, strength }, index) => (
            <li key={topic} className="flex items-center gap-2.5 text-sm">
              <span
                className="text-muted-foreground w-5 shrink-0 text-right text-xs tabular-nums"
                aria-hidden
              >
                {index + 1}
              </span>
              <span
                className={
                  scored
                    ? "w-[29%] max-w-44 shrink-0 truncate font-medium"
                    : "font-medium wrap-anywhere"
                }
                title={topic}
              >
                {topic}
              </span>
              {strength === undefined ? null : (
                <>
                  <div
                    className="segmented-3d h-3.5 min-w-0 flex-1 rounded-full! p-[3px]"
                    aria-hidden
                  >
                    {strength > 0 ? (
                      <div
                        className={`h-full rounded-full motion-safe:transition-[width] ${related ? "segment-3d-bluesky" : "segment-3d-orange"}`}
                        style={{ width: `${strength}%` }}
                      />
                    ) : null}
                  </div>
                  <span className="w-7 text-right text-xs font-semibold tabular-nums">
                    {strength}
                  </span>
                </>
              )}
            </li>
          )
        )}
      </ol>
    </div>
  );
}
