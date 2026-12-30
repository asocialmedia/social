import { expect, test } from "bun:test";

import {
  launchCaches,
  prepareStartup,
  resumeHref,
  shouldMountHome,
  startupDestination,
} from "./startup";

test("restoring another route does not start Home's editor or neighbouring feeds", () => {
  expect(shouldMountHome(false, true, false, "/discover")).toBe(false);
  expect(shouldMountHome(false, false, true, "/discover")).toBe(false);
  expect(shouldMountHome(false, true, true, "/discover")).toBe(true);
});

test("a visited Home stays mounted to retain its draft and scroll state", () => {
  expect(shouldMountHome(true, false, true, "/discover")).toBe(true);
  expect(shouldMountHome(false, true, false, "/")).toBe(true);
  expect(shouldMountHome(false, true, false, null)).toBe(true);
});

test("cold launch prioritizes only snapshots needed by the restored screen", () => {
  expect([...launchCaches("/")]).toEqual(["home"]);
  expect([...launchCaches("/posts/42")]).toEqual(["feed", "post"]);
  expect([...launchCaches("/users/alice")]).toEqual(["profile"]);
  expect([...launchCaches("/discover")]).toEqual(["explore"]);
  expect([...launchCaches("/hackernews")]).toEqual(["hn"]);
  expect([...launchCaches("/settings")]).toEqual([]);
  expect([...launchCaches("/messages")]).toEqual([]);
});

test("launch waits for the selected local caches, tolerates failure and never waits on network", async () => {
  const { promise: pending, resolve: release } =
    Promise.withResolvers<undefined>();
  let finished = false;
  const preparation = prepareStartup(
    [
      () => pending,
      () => {
        throw new Error("corrupt disk");
      },
    ],
    500
  );
  void preparation.then(() => (finished = true));
  await Bun.sleep(10);
  expect(finished).toBe(false);
  release();
  await preparation;
  expect(finished).toBe(true);
});

test("an unavailable local bridge cannot strand startup", async () => {
  const { promise } = Promise.withResolvers<undefined>();
  await prepareStartup([() => promise], 10);
});

test("deep links win over saved navigation and query parameters survive restoration", () => {
  const resume = {
    params: { comment: "a b?" },
    pathname: "/posts/saved",
    updatedAt: 1,
  };
  expect(startupDestination("/", resume)).toBe("/posts/saved");
  expect(startupDestination("/posts/deep-link", resume)).toBe(
    "/posts/deep-link"
  );
  expect(startupDestination("/", null)).toBe("/");
  expect(resumeHref(resume)).toBe("/posts/saved?comment=a%20b%3F");
});
