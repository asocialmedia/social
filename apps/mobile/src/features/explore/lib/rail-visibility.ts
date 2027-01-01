// Horizontal FlatList viewability can't tell when its parent has scrolled away.
export function railInViewport(
  top: number,
  height: number,
  start: number,
  end: number
) {
  "worklet";
  const visible = Math.min(top + height, end) - Math.max(top, start);
  return height > 0 && visible >= height * 0.7;
}
