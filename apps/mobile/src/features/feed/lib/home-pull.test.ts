import { expect, test } from "bun:test";

import { homePullAction, postsAbove } from "./home-pull";

test("a pull accepts the queued head and can only refresh after it is consumed", () => {
  expect(homePullAction(true, false, 18)).toBe("reveal");
  expect(homePullAction(true, false, 1)).toBe("reveal");
  expect(homePullAction(true, false, 0)).toBe("refresh");
});

test("a late arrival cannot overlap the active refresh or show on a hidden tab", () => {
  expect(homePullAction(true, true, 18)).toBe("refreshing");
  expect(homePullAction(false, true, 18)).toBe("inactive");
  expect(homePullAction(false, false, 18)).toBe("inactive");
});

test("a late older post does not advertise a jump to the same Latest row", () => {
  const fresh = { createdAt: "2026-12-31T15:05:00Z" };
  const older = { createdAt: "2026-12-31T14:00:00Z" };
  const posts = [fresh, older];
  expect(postsAbove(posts, "2026-12-31T15:00:00Z")).toEqual([fresh]);
  expect(postsAbove(posts, fresh.createdAt)).toEqual([]);
  expect(postsAbove(posts, undefined)).toBe(posts);
});
