import { observe } from "react-intersection-observer";

import { preloadVideoDelivery } from "./use-video-delivery";

interface NetworkEstimate {
  downlink?: number;
  effectiveType?: string;
  rtt?: number;
  saveData?: boolean;
}

export function canWarmMedia(connection?: NetworkEstimate) {
  return !(
    connection?.saveData ||
    (connection?.effectiveType && connection.effectiveType !== "4g") ||
    (connection?.downlink !== undefined && connection.downlink < 3) ||
    (connection?.rtt !== undefined && connection.rtt >= 300)
  );
}

// Native lazy loading already looks ahead. Only promote responsive previews
// after the initial page load, sharing the limit across all mounted rows.
const warming = new Set<HTMLImageElement>();

export function prepareFeedRow(row: Element) {
  for (const image of row.querySelectorAll<HTMLImageElement>(
    'img[loading="lazy"][srcset]'
  )) {
    if (warming.size >= 2) {
      break;
    }
    if (image.complete || image.closest("[inert], [hidden]")) {
      continue;
    }
    const release = () => {
      warming.delete(image);
      image.removeEventListener("load", release);
      image.removeEventListener("error", release);
      clearTimeout(expiry);
    };
    const expiry = setTimeout(release, 10_000);
    warming.add(image);
    image.addEventListener("load", release);
    image.addEventListener("error", release);
    image.loading = "eager";
  }
  const clip = row.querySelector("video[data-feed-hls]");
  if (clip && !clip.closest("[inert], [hidden]")) {
    void preloadVideoDelivery();
  }
}

export function observeFeedRow(row: HTMLDivElement | null) {
  if (!row || typeof IntersectionObserver === "undefined") {
    return;
  }
  const { connection } = navigator as Navigator & {
    connection?: NetworkEstimate;
  };
  if (!canWarmMedia(connection)) {
    return;
  }
  const root = row.closest(
    ".overflow-y-auto, .overflow-y-scroll, .overflow-auto"
  );
  const stop = observe(
    row,
    (near, entry) => {
      if (near && entry.boundingClientRect.width > 0) {
        stop();
        if (
          document.readyState === "complete" &&
          document.visibilityState === "visible" &&
          navigator.onLine &&
          canWarmMedia(connection)
        ) {
          prepareFeedRow(row);
        }
      }
    },
    { root, rootMargin: "0px 0px 400px" }
  );
  return stop;
}
