import { expect, test } from "bun:test";

import { qualityFactors, sessionExposure } from "./session-quality";

test("only distinct session impressions cause bounded fatigue and negative feedback vetoes discovery", () => {
  const now = 2_000_000;
  const events = Array.from({ length: 9 }, (_, i) => ({
    eventType: "IMPRESSION",
    id: String(i),
    createdAt: new Date(now),
    author: "a",
    topics: ["rust", "rust"],
  }));
  const [event] = events;
  if (!event) {
    throw new Error("missing event");
  }
  const session = sessionExposure(
    [
      ...events,
      event,
      { ...event, id: "old", createdAt: new Date(0) },
      { ...event, id: "new", eventType: "SKIP" },
    ],
    now
  );
  expect(session.authors.a).toBe(9);
  expect(session.topics.rust).toBe(9);
  const profile = {
    authorWeights: {},
    tagWeights: {},
    sessionTagWeights: { music: 1 },
    sessionExposure: session,
  };
  const post = {
    authorId: "a",
    id: "post",
    tags: [],
    createdAt: new Date(now),
    semanticTags: ["rust"],
    bookmarkCount: 0,
    aura: 1,
    commentCount: 0,
  };
  expect(qualityFactors(post, profile, now).visibility).toBe(0.65);
  expect(qualityFactors(post, profile, session.expiresAt).visibility).toBe(1);
  const fresh = { ...post, authorId: "b", semanticTags: ["music"] };
  expect(qualityFactors(fresh, profile, now).discovery).toBeGreaterThan(0);
  expect(
    qualityFactors(
      fresh,
      { ...profile, negativeTagWeights: { music: 0.5 } },
      now
    ).discovery
  ).toBe(0);
});
