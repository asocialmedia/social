// Seven 44-point actions and space for two counters. Keep the hit targets
// intact and let the rail scroll when even zero spacing would be too tall.
export function gustRailLayout(
  height: number,
  top: number,
  bottom: number,
  travel: number
) {
  const available = height - top - 72 - bottom - travel;
  const buttons = 7 * 44 + 56;
  const inset = Math.max(56, Math.min(96, available - buttons - 24));
  const maxHeight = Math.max(0, available - inset);
  const gap = Math.max(0, Math.min(16, Math.floor((maxHeight - buttons) / 6)));
  return { bottom: inset, gap, maxHeight };
}
