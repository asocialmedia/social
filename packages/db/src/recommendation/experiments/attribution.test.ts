import { expect, test } from "bun:test";

import { rankingAssignment } from "./attribution";

test("stable opt-in experiments default to control", () => {
  expect(rankingAssignment("u", 0).variant).toBe("control");
  expect(rankingAssignment("u", 100).variant).toBe("balanced");
  expect(rankingAssignment("u", 25)).toEqual(rankingAssignment("u", 25));
});

test("session experiment tracks control and treatment with an independent version", () => {
  const previous = process.env.ASM_FEED_FATIGUE;
  try {
    process.env.ASM_FEED_FATIGUE = "1";
    expect(rankingAssignment("u", 0)).toEqual({
      variant: "control",
      experiment: "session-v1",
      rankerVersion: "heuristic-v4",
    });
    expect(rankingAssignment("u", 100).variant).toBe("session");
  } finally {
    if (previous === undefined) {
      delete process.env.ASM_FEED_FATIGUE;
    } else {
      process.env.ASM_FEED_FATIGUE = previous;
    }
  }
});
