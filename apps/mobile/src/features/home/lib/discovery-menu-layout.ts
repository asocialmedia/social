import type { MenuAnchor } from "@/features/feed/components/more-menu";

// measureInWindow gives the label and chevron together. Extend left for the
// icon, so the first row covers the trigger without moving the label.
export function discoveryMenuLayout(anchor: MenuAnchor, windowWidth: number) {
  const inset = 12;
  const iconColumn = 16 + 12;
  const edge = 6;
  const rowHeight = Math.max(44, anchor.height + 20);
  const width = Math.min(
    anchor.width + inset * 2 + iconColumn,
    windowWidth - edge * 2
  );
  return {
    headerHeight: rowHeight - 2,
    left: Math.max(
      edge,
      Math.min(anchor.x - inset - iconColumn, windowWidth - width - edge)
    ),
    rowHeight,
    top: anchor.y + (anchor.height - rowHeight) / 2,
    width,
  };
}
