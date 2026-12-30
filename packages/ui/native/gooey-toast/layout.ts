import type { ToastPlacement } from "./internal";
import { GOOEY_JOIN } from "./theme";

export function alignToast(align: ToastPlacement["align"]) {
  if (align === "left") {
    return "flex-start";
  }
  return align === "right" ? "flex-end" : "center";
}

// Only the description contributes extra stack height. Its painted surface
// extends under the header by the join, while its text stays clear of the badge.
export function toastFrame(
  progress: number,
  measuredHeight: number,
  pillHeight: number
) {
  "worklet";
  const height = Math.ceil(measuredHeight) * progress;
  const overlap = Math.min(GOOEY_JOIN, pillHeight / 2) * progress;
  return {
    bodyHeight: height + overlap,
    bodyInset: pillHeight - overlap,
    height: pillHeight + height,
  };
}

export function toastTransform(entry: number, drag: number, top: boolean) {
  "worklet";
  return [
    { translateY: drag + (1 - entry) * (top ? -8 : 8) },
    { scale: 0.98 + entry * 0.02 },
  ];
}
