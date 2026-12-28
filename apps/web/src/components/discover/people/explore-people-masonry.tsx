"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";

import { placeExploreItems } from "@/lib/recommendations/explore-masonry";

function columnCountForWidth(width: number): number {
  if (width >= 900) {
    return 3;
  }
  if (width >= 640) {
    return 2;
  }
  return 1;
}

// Separate append-only columns prevent visible cards from jumping when new pages load.
export function ExplorePeopleMasonry({
  children,
  scope,
}: {
  children: readonly ReactElement[];
  scope: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [columnCount, setColumnCount] = useState(2);

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) {
      return;
    }
    const measure = () => {
      setColumnCount(columnCountForWidth(element.clientWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const byId = new Map(children.map((item) => [String(item.key), item]));
  const ids = [...byId.keys()];
  const signature = JSON.stringify([scope, columnCount, ids]);
  const [layout, setLayout] = useState(() => ({
    columns: placeExploreItems([], ids, columnCount),
    scope,
    signature,
  }));

  let { columns } = layout;
  if (layout.signature !== signature) {
    columns = placeExploreItems(
      layout.scope === scope ? layout.columns : [],
      ids,
      columnCount
    );
    setLayout({ columns, scope, signature });
  }

  let gridClassName = "grid grid-cols-1 items-start gap-4";
  if (columnCount === 2) {
    gridClassName = "grid grid-cols-2 items-start gap-4";
  } else if (columnCount === 3) {
    gridClassName = "grid grid-cols-3 items-start gap-4";
  }

  return (
    <div className={gridClassName} data-people-masonry ref={rootRef}>
      {columns.map((column, index) => (
        <div
          className="min-w-0 space-y-4"
          data-people-column={index}
          key={`people-col-${index}`}
        >
          {column.map((id) => (
            <div className="min-w-0" key={id}>
              {byId.get(id)}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
