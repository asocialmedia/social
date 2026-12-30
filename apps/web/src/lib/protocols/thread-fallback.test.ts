import { expect, mock, test } from "bun:test";

import { readThreadWithFallback } from "./thread-fallback";

test("a context outage can still return a newly checked post without fabricated replies", async () => {
  const lookup = mock(() => Promise.resolve("current"));
  const result = await readThreadWithFallback(
    new AbortController().signal,
    () => Promise.reject(new Error("offline")),
    lookup,
    () => true
  );
  expect(result).toEqual({ post: "current", replies: [], partial: true });
  expect(lookup).toHaveBeenCalledTimes(1);
});

test("absence, validation failures and cancellation never fall through to a second provider read", async () => {
  const controller = new AbortController();
  const lookup = mock(() => Promise.resolve("stale"));
  const absent = { post: null, replies: [] };
  expect(
    await readThreadWithFallback(
      controller.signal,
      () => Promise.resolve(absent),
      lookup,
      () => true
    )
  ).toEqual(absent);
  await expect(
    readThreadWithFallback(
      controller.signal,
      () => Promise.reject(new Error("invalid")),
      lookup,
      () => false
    )
  ).rejects.toThrow("invalid");
  await expect(
    readThreadWithFallback(
      controller.signal,
      () => {
        controller.abort();
        return Promise.reject(new Error("offline"));
      },
      lookup,
      () => true
    )
  ).rejects.toBeDefined();
  expect(lookup).not.toHaveBeenCalled();
});

test("a failed fallback remains an error", async () => {
  await expect(
    readThreadWithFallback(
      new AbortController().signal,
      () => Promise.reject(new Error("offline")),
      () => Promise.reject(new Error("not verified")),
      () => true
    )
  ).rejects.toThrow("not verified");
});
