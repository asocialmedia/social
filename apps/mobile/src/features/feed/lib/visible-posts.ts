// Viewport visibility for feed videos, plus the single autoplay owner.
//
// Two consumers share this module without prop-drilling through the gallery
// layers:
//   - `setVisiblePostIds` reports every viewable post (view tracking reads it,
//     and it is the general "on screen" signal);
//   - `setAutoplayPostId` reports the ONE post allowed to autoplay right now.
//
// Autoplay needs its own signal because "viewable" is not "one video". A
// viewable thread group can hold several posts, and two short cards can each
// cover half the viewport, so playing every visible id ran multiple players at
// once - heard as doubled, slightly detuned audio. The enabled feed therefore
// nominates a single owner (the topmost visible video) and every other tile
// stays paused.
//
// Bumps only fire when the value actually changes, so idle feeds do not
// re-render on every scroll frame.

let visibleIds: ReadonlySet<string> = new Set();
let autoplayPostId: string | null = null;
type PostListeners = Map<string, Set<(active: boolean) => void>>;
const listeners: PostListeners = new Map();
const autoplayListeners: PostListeners = new Map();

function subscribeByPost(
  registry: PostListeners,
  id: string,
  notify: (active: boolean) => void
) {
  const subscribers = registry.get(id) ?? new Set<(active: boolean) => void>();
  registry.set(id, subscribers);
  const listener = (active: boolean) => notify(active);
  subscribers.add(listener);
  return () => {
    if (subscribers.delete(listener) && subscribers.size === 0) {
      registry.delete(id);
    }
  };
}

function publish(registry: PostListeners, id: string, active: boolean) {
  for (const notify of registry.get(id) ?? []) {
    notify(active);
  }
}
const activeFeeds = new Set<string>();
const feedListeners = new Map<string, Set<() => void>>();

export function isFeedMediaActive(key: string): boolean {
  return activeFeeds.has(key);
}

export function setFeedMediaActive(key: string, active: boolean): void {
  if (activeFeeds.has(key) === active) {
    return;
  }
  if (active) {
    activeFeeds.add(key);
  } else {
    activeFeeds.delete(key);
  }
  for (const notify of feedListeners.get(key) ?? []) {
    notify();
  }
}

export function subscribeFeedMediaActivity(
  key: string,
  notify: () => void
): () => void {
  const subscribers = feedListeners.get(key) ?? new Set<() => void>();
  feedListeners.set(key, subscribers);
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
    if (subscribers.size === 0) {
      feedListeners.delete(key);
    }
  };
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const id of a) {
    if (!b.has(id)) {
      return false;
    }
  }
  return true;
}

export function setVisiblePostIds(ids: ReadonlySet<string>): void {
  if (sameSet(ids, visibleIds)) {
    return;
  }
  const previous = visibleIds;
  visibleIds = ids;
  for (const id of previous) {
    if (!ids.has(id)) {
      publish(listeners, id, false);
    }
  }
  for (const id of ids) {
    if (!previous.has(id)) {
      publish(listeners, id, true);
    }
  }
}

export function isPostVisible(postId: string): boolean {
  return visibleIds.has(postId);
}

// Viewability ticks fire on every scroll nudge, usually with the same ids.
// Lets publishers skip the exposure/view/mark fan-out when nothing moved.
export function isSameVisibilityPublish(
  previousIds: ReadonlySet<string>,
  previousAutoplay: string | null,
  nextIds: ReadonlySet<string>,
  nextAutoplay: string | null
): boolean {
  return previousAutoplay === nextAutoplay && sameSet(previousIds, nextIds);
}

export function subscribePostVisibility(
  postId: string,
  notify: (visible: boolean) => void
): () => void {
  return subscribeByPost(listeners, postId, notify);
}

// Nominates the single post allowed to autoplay, or clears it with null.
export function setAutoplayPostId(postId: string | null): void {
  if (postId === autoplayPostId) {
    return;
  }
  const previous = autoplayPostId;
  autoplayPostId = postId;
  if (previous !== null) {
    publish(autoplayListeners, previous, false);
  }
  if (postId !== null) {
    publish(autoplayListeners, postId, true);
  }
}

export function isAutoplayPost(postId: string): boolean {
  return autoplayPostId === postId;
}

// Notifies only when `postId` gains or loses the autoplay slot.
export function subscribeAutoplayPost(
  postId: string,
  notify: (isOwner: boolean) => void
): () => void {
  return subscribeByPost(autoplayListeners, postId, notify);
}

// FlashList compares indices. A prepend or a refreshed feed can replace
// the entire visible set without changing a single visible index.
export function visibleRowsChanged(
  previous: readonly { index: number; id: string }[],
  rows: readonly { id: string }[]
) {
  return previous.some(({ index, id }) => rows[index]?.id !== id);
}
