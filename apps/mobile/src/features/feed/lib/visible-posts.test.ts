import { describe, expect, test } from "bun:test";

import {
  visibleRowsChanged,
  isAutoplayPost,
  isPostVisible,
  setAutoplayPostId,
  setVisiblePostIds,
  subscribeAutoplayPost,
  subscribePostVisibility,
  isFeedMediaActive,
  setFeedMediaActive,
  subscribeFeedMediaActivity,
} from "./visible-posts";

describe("visible posts", () => {
  test("feed activity is scoped even when two tabs contain the same post", () => {
    let latestChanges = 0;
    const stop = subscribeFeedMediaActivity(
      "latest",
      () => (latestChanges += 1)
    );
    setFeedMediaActive("latest", true);
    setFeedMediaActive("latest", true);
    setFeedMediaActive("trending", true);
    setFeedMediaActive("trending", false);
    expect(isFeedMediaActive("latest")).toBe(true);
    expect(isFeedMediaActive("trending")).toBe(false);
    expect(latestChanges).toBe(1);
    setFeedMediaActive("latest", false);
    expect(latestChanges).toBe(2);
    stop();
  });
  test("publishes membership and notifies only on change", () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribePostVisibility("p1", (visible) => {
      seen.push(visible);
    });
    setVisiblePostIds(new Set(["p1", "p2"]));
    expect(isPostVisible("p1")).toBe(true);
    expect(isPostVisible("p3")).toBe(false);
    // Same membership resubmitted: no notification.
    setVisiblePostIds(new Set(["p2", "p1"]));
    setVisiblePostIds(new Set(["p2"]));
    unsubscribe();
    setVisiblePostIds(new Set());
    expect(seen).toEqual([true, false]);
    expect(isPostVisible("p1")).toBe(false);
  });
});

// Autoplay needs its own "owner" signal: "viewable" is not "one video". A
// viewable thread group can hold several posts, and two short cards can each
// cover half the viewport, so playing every visible id ran multiple players at
// once - heard as doubled, slightly detuned audio.
describe("autoplay ownership", () => {
  test("only the nominated post owns the slot", () => {
    setVisiblePostIds(new Set(["a", "b"]));
    setAutoplayPostId("b");
    expect(isAutoplayPost("b")).toBe(true);
    // Both stay visible, so view tracking is unaffected - only one plays.
    expect(isPostVisible("a")).toBe(true);
    expect(isAutoplayPost("a")).toBe(false);
  });

  test("clearing the slot leaves nobody playing", () => {
    setAutoplayPostId("a");
    setAutoplayPostId(null);
    expect(isAutoplayPost("a")).toBe(false);
  });

  test("notifies only on gaining or losing the slot", () => {
    const events: boolean[] = [];
    const unsubscribe = subscribeAutoplayPost("a", (isOwner) => {
      events.push(isOwner);
    });
    setAutoplayPostId("a");
    // Re-nominating the same id is a no-op, so idle scrolls do not re-render.
    setAutoplayPostId("a");
    setAutoplayPostId("b");
    unsubscribe();
    setAutoplayPostId("a");
    expect(events).toEqual([true, false]);
  });
});

test("recycled rows release subscriptions without detaching their replacements", () => {
  const events: boolean[] = [];
  const listener = (visible: boolean) => events.push(visible);
  const detach = subscribePostVisibility("recycled", listener);
  detach();
  const stop = subscribePostVisibility("recycled", listener);
  detach();
  setVisiblePostIds(new Set(["recycled"]));
  setVisiblePostIds(new Set(["recycled", "neighbor"]));
  setVisiblePostIds(new Set(["neighbor"]));
  stop();
  setVisiblePostIds(new Set());
  expect(events).toEqual([true, false]);
});

test("a changed post in a stationary viewport needs a fresh viewability pass", () => {
  const visible = [
    { index: 0, id: "top" },
    { index: 1, id: "second" },
  ];
  expect(
    visibleRowsChanged(visible, [
      { id: "top" },
      { id: "second" },
      { id: "tail" },
    ])
  ).toBe(false);
  expect(
    visibleRowsChanged(visible, [
      { id: "new" },
      { id: "top" },
      { id: "second" },
    ])
  ).toBe(true);
  expect(visibleRowsChanged(visible, [{ id: "top" }])).toBe(true);
});
