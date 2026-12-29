interface Bounds {
  top: number;
  bottom: number;
}
interface Slot {
  getBoundingClientRect: () => Bounds;
}

// A previous slot can still intersect the viewport after a snap. Measure
// the center independently of observer delivery order and fractional heights.
export function centeredGust(
  viewport: Bounds,
  slots: ArrayLike<Slot>
): number | undefined {
  if (viewport.bottom <= viewport.top || !slots.length) {
    return;
  }
  const center = (viewport.top + viewport.bottom) / 2;
  let low = 0;
  let high = slots.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (slots[middle].getBoundingClientRect().bottom <= center) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const slot = slots[low].getBoundingClientRect();
  return slot.top <= center && center < slot.bottom ? low : undefined;
}
