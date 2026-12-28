import { observe } from "react-intersection-observer";

import { preloadVideoDelivery } from "./use-video-delivery";

// Promote the actual rendered elements. A second Image() would race srcset
// selection and issue duplicate requests for viewer-checked, no-store assets.
export function prepareFeedRow(row: Element) {
  let remaining = 6;
  for (const image of row.querySelectorAll<HTMLImageElement>(
    'img[loading="lazy"]'
  )) {
    if (image.complete || image.closest("[inert], [hidden]")) {
      continue;
    }
    image.loading = "eager";
    remaining -= 1;
    if (!remaining) {
      break;
    }
  }
  const clip = row.querySelector("video[data-feed-hls]");
  if (clip && !clip.closest("[inert], [hidden]")) {
    void preloadVideoDelivery();
  }
}

// Observe the row outside the skipped subtree. The document viewport alone
// cannot extend rootMargin past the feed's own scrolling clip.
export function observeFeedRow(row: HTMLDivElement | null) {
  if (!row || typeof IntersectionObserver === "undefined") {
    return;
  }
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  if (connection?.saveData || connection?.effectiveType?.includes("2g")) {
    return;
  }
  const root = row.closest(
    ".overflow-y-auto, .overflow-y-scroll, .overflow-auto"
  );
  const stop = observe(
    row,
    (near, entry) => {
      if (near && entry.boundingClientRect.width > 0) {
        prepareFeedRow(row);
        stop();
      }
    },
    { root, rootMargin: "800px 0px 2400px" }
  );
  return stop;
}
