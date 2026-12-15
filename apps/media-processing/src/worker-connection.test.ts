import { expect, test } from "bun:test";

import { workerConnection } from "./worker-connection";

test("blocking workers retry indefinitely with bounded jitter after a disconnect", () => {
  const connection = workerConnection("redis://localhost");
  expect(connection.maxRetriesPerRequest).toBeNull();
  expect(connection.keepAlive).toBe(15_000);
  for (const [attempt, minimum] of [
    [1, 500],
    [2, 1000],
    [50, 15_000],
  ]) {
    const delay = connection.retryStrategy(attempt);
    expect(delay).toBeGreaterThanOrEqual(minimum);
    expect(delay).toBeLessThan(minimum + 500);
  }
});
