export type FeedPullState =
  | "idle"
  | "pulling"
  | "ready"
  | "refreshing"
  | "error";

export function bindFeedPull(
  scrollContainer: HTMLElement,
  {
    busy,
    feedOffset,
    onRefresh,
    setPullState,
  }: {
    busy: () => boolean;
    feedOffset: () => number;
    onRefresh: () => void;
    setPullState: (state: FeedPullState) => void;
  }
) {
  function onTouchCancel() {
    touch = null;
    if (!busy()) {
      setPullState("idle");
    }
  }
  let touch: {
    x: number;
    y: number;
    baseline: number | null;
    distance: number;
  } | null = null;
  const onTouchStart = (event: TouchEvent) => {
    const [first] = event.touches;
    if (!first || event.touches.length !== 1 || busy()) {
      onTouchCancel();
      return;
    }
    touch = {
      baseline: null,
      distance: 0,
      x: first.clientX,
      y: first.clientY,
    };
  };
  const onTouchMove = (event: TouchEvent) => {
    const [first] = event.touches;
    if (!touch) {
      return;
    }
    if (!first || event.touches.length !== 1) {
      onTouchCancel();
      return;
    }
    if (Math.abs(first.clientX - touch.x) > 16 || first.clientY < touch.y - 8) {
      touch = null;
      setPullState("idle");
      return;
    }
    if (scrollContainer.scrollTop > feedOffset() + 1) {
      touch.baseline = null;
      touch.distance = 0;
      return;
    }
    if (touch.baseline === null) {
      touch.baseline = first.clientY;
    }
    touch.distance = Math.max(0, first.clientY - touch.baseline) * 0.55;
    if (touch.distance > 8) {
      if (event.cancelable) {
        event.preventDefault();
      }
      setPullState(touch.distance > 90 ? "ready" : "pulling");
    }
  };
  const onTouchEnd = () => {
    const distance = touch?.distance ?? 0;
    touch = null;
    if (busy()) {
      return;
    }
    if (distance <= 90) {
      setPullState("idle");
      return;
    }
    onRefresh();
  };
  scrollContainer.addEventListener("touchstart", onTouchStart, {
    passive: true,
  });
  scrollContainer.addEventListener("touchmove", onTouchMove, {
    passive: false,
  });
  scrollContainer.addEventListener("touchend", onTouchEnd);
  scrollContainer.addEventListener("touchcancel", onTouchCancel);
  return () => {
    scrollContainer.removeEventListener("touchstart", onTouchStart);
    scrollContainer.removeEventListener("touchmove", onTouchMove);
    scrollContainer.removeEventListener("touchend", onTouchEnd);
    scrollContainer.removeEventListener("touchcancel", onTouchCancel);
  };
}
