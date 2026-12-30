// Desktop sidebar's `.pill-nav-active`: tonal primary tint, hairline
// primary border and the inner lip, never a saturated fill. Light keys off
// primary hsl(22.93 92.59% 52.35%) ~= #f66b15; `.dark .pill-nav-active`
// swaps to the warmer #ffb054 glyph on an accent-orange tint.
export const NAV_ACTIVE_LIGHT = {
  color: "#f66b15",
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.45), inset 0 1px 2px rgba(255, 255, 255, 0.5), inset 0 -1px 2px rgba(0, 0, 0, 0.04), 0 0 0 1px rgba(246, 107, 21, 0.25), 0 1px 2px rgba(0, 0, 0, 0.06)",
  tint: ["rgba(246, 107, 21, 0.14)", "rgba(246, 107, 21, 0.08)"],
} as const;
export const NAV_ACTIVE_DARK = {
  color: "#ffb054",
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.08), inset 0 1px 2px rgba(255, 255, 255, 0.06), inset 0 -2px 4px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(255, 149, 0, 0.3), 0 1px 3px rgba(0, 0, 0, 0.2)",
  tint: ["rgba(255, 149, 0, 0.18)", "rgba(230, 85, 0, 0.1)"],
} as const;

export function navigationPill(isDark: boolean) {
  return isDark ? NAV_ACTIVE_DARK : NAV_ACTIVE_LIGHT;
}

export const NAV_PRESSED_DARK = {
  color: "#ffffff",
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(45, 50, 60, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.12)",
  tint: ["#8f96a3", "#5c6370"],
} as const;
