import type { ToastState } from "./types";

// Port of the `:root` custom properties in gooey-toast@0.2.2 `dist/styles.css`.
//
// The stylesheet declares the state tones as `oklch(...)`, which neither Hermes
// nor `StyleSheet` can parse. The values below are the same colours resolved to
// sRGB hex at build time, so a native toast is tinted identically to the web
// one. `oklch(L C H)` -> sRGB was resolved with the standard OKLab matrices.
export const STATE_TONES: Record<ToastState, string> = {
  action: "#2b7fff",
  error: "#fb2c36",
  info: "#00a6f4",
  loading: "#737373",
  success: "#3ac530",
  warning: "#f0b100",
};

// Upstream `styles.css` `:root` geometry, in the dp/px that RN uses directly.
export const TOAST_WIDTH = 350;
export const TOAST_HEIGHT = 44;
export const DEFAULT_ROUNDNESS = 18;

// The shoulder sits ten points inside the header at full expansion.
export const GOOEY_JOIN = 10;
export const GOOEY_DURATION_MS = 240;

// Wait for the outline to widen before revealing the text.
export const CONTENT_REVEAL_RATIO = 0.7;

// `cubic-bezier(0.22, 1, 0.36, 1)` expressed as the four control values
// Reanimated/Easing expects.
export const GOOEY_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

// Filter the finished silhouette so no shadow can fall between its two parts.
export const OUTER_SHADOW =
  "drop-shadow(0px 2px 1.5px rgba(0,0,0,0.35)) drop-shadow(0px 14px 13px rgba(0,0,0,0.42))";

export const BADGE_SIZE = 22.4;
export const BADGE_ICON_SIZE = 12.8;
export const BADGE_TOP_COLOR = "#ff9500";
// `[data-gooey-title] { color: #f5f5f5 }` in the shell stylesheet.
export const TITLE_COLOR = "#f5f5f5";
// `[data-gooey-description] { color: rgba(229, 229, 229, 0.85) }`.
export const DESCRIPTION_COLOR = "rgba(229, 229, 229, 0.85)";

// `--gooey-fill` default when a toast does not pass `fill`.
export const DEFAULT_FILL = "#FFFFFF";

// `color-mix(in oklch, var(--_tone) N%, transparent)` is how upstream tints
// the timeout track with the state tone. RN needs a real
// rgba(), so the mix is resolved numerically against the tone's own channels.
export const TRACK_TINT_RATIO = 0.18;

const clampChannel = (value: number): number =>
  Math.min(255, Math.max(0, value));

// Resolves `#rrggbb` at `ratio` opacity. Only the six-digit form is accepted
// because STATE_TONES is the sole source and every entry is six digits.
export function toneAlpha(tone: string, ratio: number): string {
  const value = Number.parseInt(tone.slice(1), 16);
  const red = Math.floor(value / 65_536) % 256;
  const green = Math.floor(value / 256) % 256;
  const blue = value % 256;
  return `rgba(${clampChannel(red)}, ${clampChannel(green)}, ${clampChannel(blue)}, ${ratio})`;
}
