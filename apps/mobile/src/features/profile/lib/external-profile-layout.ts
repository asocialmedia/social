// Reserve the avatar and gutter, then budget for the wider Following state.
export function externalProfileLayout(
  width: number,
  fontScale: number,
  canFollow: boolean,
  hasOptions = false
) {
  const content = width - 32;
  const visit = 46 + 100 * fontScale;
  const actions =
    visit + (hasOptions ? 50 : 0) + (canFollow ? 38 + 60 * fontScale : 0);
  return {
    besideAvatar: content >= 112 + actions && fontScale <= 1.5,
    stackedActions: content < actions,
    stackedStats: content < 210 * fontScale,
    scrollTabs: width < 230 * fontScale,
  };
}
