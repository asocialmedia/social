"use client";

import { EngagementSession } from "@asm/media";
import type React from "react";
import { useEffect, useRef } from "react";

import { useSession } from "@/lib/auth/session-context";
import {
  canonicalExposureFeed,
  rememberFeedExposure,
} from "@/lib/posts/feed-exposure";
import {
  FEED_POST_VISIBLE_EVENT,
  isRecommendationVisible,
} from "@/lib/posts/recommendation-visibility";
import { allowRecommendationEvent } from "@/lib/privacy-preferences";
import { recordFeedRenderTiming } from "@/lib/recommendations/feed-render-timing";
import { createFeedbackDelivery } from "@/lib/recommendations/feedback-delivery";
import type { FeedbackEvent } from "@/lib/recommendations/feedback-delivery";
import { createBrowserJournal } from "@/lib/recommendations/feedback-journal";

type RecommendationEventType = FeedbackEvent["eventType"];
const networkReceipts = new Map<
  string,
  { networkToken: string; networkSource?: string; viewerId: string }
>();

export function trackNetworkAction(
  postId: string,
  eventType: RecommendationEventType
): void {
  const receipt = networkReceipts.get(postId);
  if (receipt && receipt.networkSource !== "asm") {
    trackRecommendationEvent({ ...receipt, eventType, postId });
  }
}

const delivery = createFeedbackDelivery(
  (path, init) => fetch(path, init),
  allowRecommendationEvent,
  () => window.dispatchEvent(new Event("network:learned"))
);
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let owner: string | undefined;
export function selectFeedbackViewer(viewerId?: string, login?: string) {
  const next = viewerId ? JSON.stringify([viewerId, login]) : undefined;
  if (next === owner) {
    return;
  }
  owner = next;
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
  }
  flushTimer = null;
  networkReceipts.clear();
  const journal =
    next &&
    login &&
    typeof indexedDB !== "undefined" &&
    typeof navigator !== "undefined" &&
    navigator.locks
      ? createBrowserJournal(next)
      : undefined;
  const loaded = delivery.setViewer(viewerId, journal);
  if (loaded) {
    void loaded.then(() => {
      if (next === owner && delivery.size()) {
        return scheduleFlush();
      }
      return null;
    });
  }
}

async function flushEvents() {
  await delivery.flush();
  if (delivery.size() > 0) {
    scheduleFlush();
  }
}
function scheduleFlush() {
  flushTimer ??= setTimeout(() => {
    flushTimer = null;
    void flushEvents();
  }, delivery.retryDelay());
}
export function trackRecommendationEvent({
  viewerId,
  ...event
}: Omit<FeedbackEvent, "eventId"> & { viewerId: string; eventId?: string }) {
  delivery.push(viewerId, {
    ...event,
    eventId: event.eventId ?? crypto.randomUUID(),
  });
  if (delivery.size() >= 50 && delivery.retryDelay() === 2000) {
    void flushEvents();
  } else if (delivery.size()) {
    scheduleFlush();
  }
}

// Tells every mounted ranked surface to drop this post right now. The durable
// side of the dismissal is a server action (hideRecommendationPost), not a
// queued telemetry event: the feed must hide instantly, and the write must be
// undone reliably if the viewer taps Undo. Surfaces (the self-healing FeedView,
// the gust reel) listen for this and remove the id locally.
export function markRecommendationNotInterested(postId: string): void {
  window.dispatchEvent(new Event("network:learned"));
  trackNetworkAction(postId, "NOT_INTERESTED");
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("recommendation:not-interested", {
        detail: { postId },
      })
    );
  }
}

// The inverse of markRecommendationNotInterested: undo restores the post to
// every surface showing it, so a mis-tap does not require a reload.
export function clearRecommendationNotInterested(postId: string): void {
  window.dispatchEvent(new Event("network:learned"));
  trackNetworkAction(postId, "REMOVE_NOT_INTERESTED");
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("recommendation:interested", {
        detail: { postId },
      })
    );
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("asm:feedback-stop", () => selectFeedbackViewer());
  window.addEventListener("storage", (event) => {
    if (event.key === "asm:feedback-stop") {
      selectFeedbackViewer();
    }
    if (event.key === "asm:privacy:recommendations" || event.key === null) {
      delivery.prune();
    }
  });
  window.addEventListener("online", () => {
    void flushEvents();
  });
  window.addEventListener("asm:privacy-changed", () => {
    delivery.prune();
  });
  window.addEventListener("pagehide", () => {
    void flushEvents();
  });
}

interface RecommendationTrackerProps {
  exposureFeed?: string;
  networkToken?: string;
  networkSource?: string;
  children: React.ReactNode;
  // Layout pass-through. Full-height media (the gust reel) needs this wrapper to
  // forward the parent's height so the card is sized from the available space
  // instead of its own video's intrinsic dimensions.
  className?: string;
  postId: string;
  requestId?: string;
}

export function RecommendationTracker({
  exposureFeed,
  networkToken,
  networkSource,
  children,
  className,
  postId,
  requestId,
}: RecommendationTrackerProps) {
  const { user } = useSession();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current || typeof window === "undefined") {
      return;
    }
    if (networkToken && user) {
      networkReceipts.delete(postId);
      networkReceipts.set(postId, {
        networkSource,
        networkToken,
        viewerId: user.id,
      });
      if (networkReceipts.size > 500) {
        const oldest = networkReceipts.keys().next().value;
        if (oldest) {
          networkReceipts.delete(oldest);
        }
      }
    }
    const element = containerRef.current;
    let visible = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const session = new EngagementSession((event) => {
      if (!user) {
        return;
      }
      trackRecommendationEvent({
        ...event,
        viewerId: user.id,
        networkSource,
        networkToken,
        postId,
        requestId,
      });
    });
    const sample = () => {
      const video = element.querySelector("video");
      session.sample(
        {
          buffering: video ? video.readyState < 3 : undefined,
          duration: video?.duration,
          failed: Boolean(video?.error),
          foreground: document.visibilityState === "visible",
          playing: video ? !video.paused : undefined,
          position: video?.currentTime,
          video: Boolean(video),
          visible,
        },
        performance.now()
      );
    };
    const stop = (leaving: boolean) => {
      sample();
      session.stop(leaving);
      if (timer !== null) {
        clearInterval(timer);
      }
      timer = null;
    };
    const visibilityChanged = () => {
      stop(false);
      if (visible && document.visibilityState === "visible") {
        element.dispatchEvent(
          new CustomEvent(FEED_POST_VISIBLE_EVENT, {
            bubbles: true,
            detail: postId,
          })
        );
        sample();
        timer = setInterval(sample, 250);
      }
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        const next = isRecommendationVisible(entry);
        if (next === visible) {
          return;
        }
        if (!next) {
          stop(true);
        }
        visible = next;
        if (next) {
          const path = window.location.pathname;
          if (path === "/" || path === "/gusts" || path === "/discover") {
            let surface: "home" | "gusts" | "explore" =
              path === "/gusts" ? "gusts" : "home";
            if (path === "/discover") {
              surface = "explore";
            }
            recordFeedRenderTiming(surface, exposureFeed ?? "default");
            rememberFeedExposure(
              user?.id ?? "guest",
              surface,
              postId,
              Date.now(),
              exposureFeed ? canonicalExposureFeed(exposureFeed) : undefined
            );
          }
          visibilityChanged();
        }
      },
      { threshold: [0, 0.1, 0.25, 0.5, 0.6] }
    );
    observer.observe(element);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibilityChanged);
      stop(true);
    };
  }, [exposureFeed, postId, requestId, user, networkToken, networkSource]);

  return (
    <div className={className} ref={containerRef}>
      {children}
    </div>
  );
}
