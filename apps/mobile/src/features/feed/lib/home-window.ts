export const homeWindowAge = 12 * 60 * 60 * 1000;

// Keep a contiguous range. Leave room for the next swipe even at the
// boundary of the first window, without ever pairing a gap with a cursor.
export function homeWindowStart(length: number, limit: number, index: number) {
  if (length <= limit || index < limit - 1) {
    return 0;
  }
  return Math.min(length - limit, index - Math.floor((limit - 1) / 2));
}
