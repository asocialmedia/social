import { expect, test } from "bun:test";

import {
  allowRecommendationEvent,
  collectionEnabled,
  passiveSignals,
  setCollection,
} from "./privacy-preferences";

test("browser choices gate passive signals independently and preserve explicit feedback", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), { localStorage }),
  });
  try {
    expect(collectionEnabled("recommendations")).toBe(true);
    setCollection("recommendations", false);
    for (const eventType of passiveSignals) {
      expect(allowRecommendationEvent({ eventType })).toBe(false);
    }
    expect(allowRecommendationEvent({ eventType: "NOT_INTERESTED" })).toBe(
      true
    );
    expect(collectionEnabled("searchMetrics")).toBe(true);
    setCollection("searchMetrics", false);
    setCollection("recommendations", true);
    expect(collectionEnabled("searchMetrics")).toBe(false);
    expect(allowRecommendationEvent({ eventType: "DWELL" })).toBe(true);
  } finally {
    if (original) {
      Object.defineProperty(globalThis, "window", original);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
});
