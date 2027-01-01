// Show the actual queue length so even a single reveal above 20 is visible.
export function newContentLabel(
  count: number,
  noun = "post",
  ranked = false
): string {
  return `${count} ${ranked ? "unseen" : "new"} ${noun}${count === 1 ? "" : "s"}`;
}
