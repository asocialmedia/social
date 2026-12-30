import type { ToastPlacement } from "./internal";
import { CONTENT_REVEAL_RATIO, GOOEY_JOIN } from "./theme";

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

// Draw clockwise from the wide edge. Each shoulder has a convex outside
// corner followed by a concave turn into the pill. Short ledges share the
// available space so neither curve doubles back on a long title.
export function toastOutline(
  container: number,
  header: number,
  align: ToastPlacement["align"],
  frame: ReturnType<typeof toastFrame>,
  progress: number,
  roundness: number
) {
  "worklet";
  const width = Math.min(header, container);
  const slack = container - width;
  let left = 0;
  if (align === "right") {
    left = slack;
  } else if (align === "center") {
    left = slack / 2;
  }
  const right = left + width;
  // Finish widening before the first text becomes visible.
  const spread = Math.min(1, progress / CONTENT_REVEAL_RATIO);
  const bodyLeft = left * (1 - spread);
  const bodyRight = right + (container - right) * spread;
  const { height } = frame;
  const radius = Math.max(
    0,
    Math.min(roundness, width / 2, frame.bodyInset / 2)
  );
  const shoulder = Math.max(2 * radius, frame.bodyHeight);
  const leftTurn = Math.min(radius, (left - bodyLeft) / 2);
  const rightTurn = Math.min(radius, (bodyRight - right) / 2);
  return [
    `M${bodyLeft + radius} 0 H${bodyRight - radius} Q${bodyRight} 0 ${bodyRight} ${radius}`,
    `V${shoulder - rightTurn} Q${bodyRight} ${shoulder} ${bodyRight - rightTurn} ${shoulder}`,
    `H${right + rightTurn} Q${right} ${shoulder} ${right} ${shoulder + rightTurn}`,
    `V${height - radius} Q${right} ${height} ${right - radius} ${height}`,
    `H${left + radius} Q${left} ${height} ${left} ${height - radius}`,
    `V${shoulder + leftTurn} Q${left} ${shoulder} ${left - leftTurn} ${shoulder}`,
    `H${bodyLeft + leftTurn} Q${bodyLeft} ${shoulder} ${bodyLeft} ${shoulder - leftTurn}`,
    `V${radius} Q${bodyLeft} 0 ${bodyLeft + radius} 0 Z`,
  ].join(" ");
}
