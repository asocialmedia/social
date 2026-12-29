"use client";

import {
  SIDEBAR_SWIPE_EDGE,
  SIDEBAR_SWIPE_LOCK,
  SIDEBAR_VERTICAL_LIMIT,
  sidebarSwipeDirection,
  sidebarSwipeProgress,
  shouldCommitSidebarSwipe,
} from "@asm/ui/lib/sidebar-swipe";
import type { SidebarSide } from "@asm/ui/lib/sidebar-swipe";
import { useEffect } from "react";

function ownsHorizontalTouch(target: EventTarget | null, host: HTMLElement) {
  if (
    !(target instanceof Element) ||
    target.closest(
      "input, textarea, select, [contenteditable=true], [role=slider], [data-sidebar-scroll-x]"
    )
  ) {
    return true;
  }
  for (
    let el: Element | null = target;
    el && el !== host;
    el = el.parentElement
  ) {
    if (
      el.scrollWidth > el.clientWidth &&
      ["auto", "scroll"].includes(getComputedStyle(el).overflowX)
    ) {
      return true;
    }
  }
  return false;
}

export function attachSidebarSwipe(
  host: HTMLElement,
  side: SidebarSide,
  setOpen: (open: boolean) => void
) {
  let cleanup: (() => void) | undefined;

  function start(event: TouchEvent) {
    cleanup?.();
    const [touch] = event.touches;
    if (event.touches.length !== 1 || !touch) {
      return;
    }
    const drawer = host.querySelector<HTMLElement>(
      ":scope > [data-sidebar-drawer]"
    );
    const open = Boolean(drawer);
    const bounds = host.getBoundingClientRect();
    const edge =
      side === "left"
        ? touch.clientX - bounds.left
        : bounds.right - touch.clientX;
    if (
      (drawer && drawer.dataset.state !== "open") ||
      (!open && edge > SIDEBAR_SWIPE_EDGE) ||
      ownsHorizontalTouch(event.target, host)
    ) {
      return;
    }
    const direction = sidebarSwipeDirection(side, open);
    const width =
      drawer?.offsetWidth ??
      Math.min(
        bounds.width * 0.76,
        22 *
          (Number(
            getComputedStyle(document.documentElement).fontSize.replace(
              "px",
              ""
            )
          ) || 16)
      );
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    let dragging = false;
    let distance = 0;
    let lastTime = event.timeStamp;
    let velocity = 0;

    function finish(commit: boolean) {
      host.removeEventListener("touchmove", move);
      host.removeEventListener("touchend", end);
      host.removeEventListener("touchcancel", cancel);
      cleanup = undefined;
      if (!dragging) {
        return;
      }
      host.style.removeProperty("--sidebar-drag");
      delete host.dataset.sidebarDragging;
      setOpen(commit ? !open : open);
    }
    function cancel() {
      finish(false);
    }
    function end(e: TouchEvent) {
      const speed = e.timeStamp - lastTime > 90 ? 0 : velocity;
      finish(shouldCommitSidebarSwipe(distance, speed, width));
    }
    function move(e: TouchEvent) {
      const [current] = e.touches;
      if (!e.cancelable || e.touches.length !== 1 || !current) {
        cancel();
        return;
      }
      const dx = (current.clientX - touch.clientX) * direction;
      if (!dragging) {
        if (
          Math.abs(current.clientY - touch.clientY) > SIDEBAR_VERTICAL_LIMIT ||
          dx < -SIDEBAR_SWIPE_LOCK
        ) {
          cancel();
          return;
        }
        if (dx < SIDEBAR_SWIPE_LOCK) {
          return;
        }
        dragging = true;
        if (!reducedMotion) {
          host.dataset.sidebarDragging = "";
          if (!open) {
            setOpen(true);
          }
        }
      }
      e.preventDefault();
      velocity = ((dx - distance) * 1000) / Math.max(1, e.timeStamp - lastTime);
      lastTime = e.timeStamp;
      distance = dx;
      if (!reducedMotion) {
        host.style.setProperty(
          "--sidebar-drag",
          String(sidebarSwipeProgress(open, distance, width))
        );
      }
    }

    // Only eligible starts install a blocking listener. Carousels keep native
    // momentum and snapping, even when already at the end of their track.
    cleanup = cancel;
    host.addEventListener("touchmove", move, { passive: false });
    host.addEventListener("touchend", end);
    host.addEventListener("touchcancel", cancel);
  }

  host.addEventListener("touchstart", start, { passive: true });
  return () => {
    host.removeEventListener("touchstart", start);
    cleanup?.();
  };
}

export function useSidebarSwipe(
  host: HTMLElement | null,
  side: SidebarSide,
  setOpen: (open: boolean) => void
) {
  useEffect(() => {
    if (host) {
      return attachSidebarSwipe(host, side, setOpen);
    }
  }, [host, side, setOpen]);
}
