interface HeaderViewport extends EventTarget {
  scrollTop: number;
}

export function attachCommunityHeaderSnap({
  viewport,
  interactionTarget,
  initialCompact = viewport.scrollTop > 2,
  onCompactChange,
  onTopBarHiddenChange,
}: {
  viewport: HeaderViewport;
  interactionTarget: EventTarget;
  initialCompact?: boolean;
  onCompactChange: (compact: boolean) => void;
  onTopBarHiddenChange?: (hidden: boolean) => void;
}) {
  let compact = initialCompact;
  let touch: { x: number; y: number } | null = null;
  let lastOffset = viewport.scrollTop;
  onCompactChange(compact);
  const change = (next: boolean) => {
    if (compact !== next) {
      compact = next;
      onCompactChange(next);
      // Collapsing the banner adjusts scrollTop to preserve the visible post.
      lastOffset = viewport.scrollTop;
    }
  };
  const intent = (down: boolean) => {
    onTopBarHiddenChange?.(down);
    if (down) {
      change(true);
    } else if (viewport.scrollTop <= 1) {
      change(false);
    }
  };
  const wheel = (event: Event) => {
    const wheelEvent = event as WheelEvent;
    if (
      wheelEvent.ctrlKey ||
      Math.abs(wheelEvent.deltaY) <= Math.abs(wheelEvent.deltaX)
    ) {
      return;
    }
    intent(wheelEvent.deltaY > 0);
  };
  const pointerDown = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType === "touch" || pointer.pointerType === "pen") {
      touch = { x: pointer.clientX, y: pointer.clientY };
    }
  };
  const pointerMove = (event: Event) => {
    if (!touch) {
      return;
    }
    const { clientX: x, clientY: y } = event as PointerEvent;
    const dy = Math.abs(y - touch.y);
    const dx = Math.abs(x - touch.x);
    if (dx >= 6 && dx > dy) {
      touch = null;
      return;
    }
    if (dy >= 6) {
      intent(y < touch.y);
      touch = { x, y };
    }
  };
  const pointerUp = () => {
    touch = null;
  };
  const keyDown = (event: Event) => {
    const keyboard = event as KeyboardEvent;
    const target = event.target as HTMLElement | null;
    if (
      event.defaultPrevented ||
      target?.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(
        target?.tagName ?? ""
      )
    ) {
      return;
    }
    if (["ArrowDown", "PageDown", "End", " "].includes(keyboard.key)) {
      intent(!(keyboard.key === " " && keyboard.shiftKey));
    } else if (["ArrowUp", "PageUp", "Home"].includes(keyboard.key)) {
      intent(false);
    }
  };
  const scroll = () => {
    const offset = viewport.scrollTop;
    if (Math.abs(offset - lastOffset) >= 8 || (offset <= 0 && lastOffset > 0)) {
      onTopBarHiddenChange?.(offset > lastOffset);
      lastOffset = offset;
    }
    if (offset > 2) {
      change(true);
    }
  };
  viewport.addEventListener("wheel", wheel, { passive: true });
  viewport.addEventListener("pointerdown", pointerDown, { passive: true });
  viewport.addEventListener("pointermove", pointerMove, { passive: true });
  viewport.addEventListener("keydown", keyDown);
  viewport.addEventListener("scroll", scroll, { passive: true });
  interactionTarget.addEventListener("pointerup", pointerUp, { passive: true });
  interactionTarget.addEventListener("pointercancel", pointerUp, {
    passive: true,
  });
  interactionTarget.addEventListener("blur", pointerUp);
  return () => {
    viewport.removeEventListener("wheel", wheel);
    viewport.removeEventListener("pointerdown", pointerDown);
    viewport.removeEventListener("pointermove", pointerMove);
    viewport.removeEventListener("keydown", keyDown);
    viewport.removeEventListener("scroll", scroll);
    interactionTarget.removeEventListener("pointerup", pointerUp);
    interactionTarget.removeEventListener("pointercancel", pointerUp);
    interactionTarget.removeEventListener("blur", pointerUp);
  };
}
