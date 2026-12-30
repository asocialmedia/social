import { expect, test } from "bun:test";

import { readLibraryStatuses } from "./library-reads";

test("a failed federated lookup cannot mark a saved post withdrawn", async () => {
  let pending = 0;
  let peak = 0;
  const results = await readLibraryStatuses(
    ["down", "absent", "a", "b", "c", "d", "a"],
    new AbortController().signal,
    async (uri) => {
      pending += 1;
      peak = Math.max(peak, pending);
      await Promise.resolve();
      pending -= 1;
      if (uri === "down") {
        throw new Error("unavailable");
      }
      return uri === "absent" ? null : uri;
    }
  );
  expect(peak).toBe(4);
  expect(results.has("down")).toBe(false);
  expect(results.get("absent")).toBeNull();
  expect(results.get("d")).toBe("d");
  expect(results.size).toBe(5);
});

test("a cancelled reader never persists a partial library", async () => {
  const controller = new AbortController();
  await expect(
    readLibraryStatuses(["a"], controller.signal, () => {
      controller.abort();
      return Promise.resolve("a");
    })
  ).rejects.toBeDefined();
});
