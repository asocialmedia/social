interface Change {
  viewer: string;
  postId: string;
  saved: boolean;
  bookmarkId?: string;
}
const listeners = new Set<(change: Change) => void>();
export function onBookmarkChange(listener: (change: Change) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function bookmarkChanged(
  viewer: string,
  postId: string,
  saved: boolean,
  bookmarkId?: string
) {
  for (const listener of listeners) {
    listener({ viewer, postId, saved, bookmarkId });
  }
}
