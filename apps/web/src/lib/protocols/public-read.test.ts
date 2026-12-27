import { expect, test } from "bun:test";

import { concurrentPublicRead } from "./public-read";

test("readers share one in-flight public response and stop independently", async () => {
  const run = concurrentPublicRead<string>();
  const pending = Promise.withResolvers<string>();
  const first = new AbortController();
  const next = new AbortController();
  const transports: AbortSignal[] = [];
  const read = (signal: AbortSignal) => {
    transports.push(signal);
    return pending.promise;
  };
  const abandoned = run("head", first.signal, read);
  const waiting = run("head", next.signal, read);
  first.abort();
  await expect(abandoned).rejects.toThrow();
  expect(transports).toHaveLength(1);
  expect(transports[0]?.aborted).toBe(false);
  pending.resolve("public");
  expect(await waiting).toBe("public");
  expect(await run("head", next.signal, () => Promise.resolve("updated"))).toBe(
    "updated"
  );
});
test("another scope never joins an abandoned, failed or restricted read", async () => {
  const run = concurrentPublicRead<string>();
  const first = new AbortController();
  const next = new AbortController();
  const signals: AbortSignal[] = [];
  const pending = run("explicit", first.signal, (signal) => {
    signals.push(signal);
    return Promise.withResolvers<string>().promise;
  });
  expect(
    await run("standard", next.signal, () => Promise.resolve("safe"))
  ).toBe("safe");
  first.abort();
  await expect(pending).rejects.toThrow();
  expect(signals[0]?.aborted).toBe(true);
  await expect(
    run("explicit", next.signal, () => Promise.reject(new Error("offline")))
  ).rejects.toThrow("offline");
  expect(
    await run("explicit", next.signal, () => Promise.resolve("available"))
  ).toBe("available");
});
