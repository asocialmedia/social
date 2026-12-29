export function sidebarRevealLayout(width: number, side: "left" | "right") {
  const drawerWidth = Math.min(Math.round(width * 0.76), 352);
  const scale = 0.976;
  // RN scales from the center. Keep the exposed edge aligned with the drawer.
  const travel = drawerWidth - (width * (1 - scale)) / 2;
  return { drawerWidth, scale, translateX: side === "left" ? travel : -travel };
}
