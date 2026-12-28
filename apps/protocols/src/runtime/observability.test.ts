import { expect, mock, test } from "bun:test";

import { ProtocolError } from "@asm/protocols/contracts";

import {
  createDiscoveryWarmupFailureReporter,
  createProtocolObserver,
  observeRequest,
} from "./observability";

test("detached warmup failures emit sanitized warnings with a cooldown", async () => {
  let now = 0;
  const logger = { debug: mock(), error: mock(), info: mock(), warn: mock() };
  const report = createDiscoveryWarmupFailureReporter(logger, () => now);
  await Promise.reject(new Error("sensitive cursor and stored payload")).catch(
    report
  );
  report();
  now = 29_999;
  report();
  expect(logger.warn).toHaveBeenCalledTimes(1);
  now = 30_000;
  report();
  expect(logger.warn.mock.calls).toEqual([
    [
      { event: "discovery.inventory.warmup_failed" },
      "Discovery inventory warmup failed",
    ],
    [
      { event: "discovery.inventory.warmup_failed" },
      "Discovery inventory warmup failed",
    ],
  ]);
});

test("background backpressure records a deferral without suppressing subsequent storage errors", () => {
  const logger = { debug: mock(), error: mock(), info: mock(), warn: mock() };
  const report = createDiscoveryWarmupFailureReporter(logger);
  report(new ProtocolError("capacity", "Busy"));
  report(new ProtocolError("rate_limited", "Cooling down", 30));
  expect(logger.debug).toHaveBeenCalledTimes(2);
  expect(logger.warn).not.toHaveBeenCalled();
  report(new ProtocolError("unavailable", "Storage unavailable"));
  expect(logger.warn).toHaveBeenCalledTimes(1);
});

test("normal discovery expiry is debug telemetry while malformed requests still warn", async () => {
  const logger = { debug: mock(), error: mock(), info: mock(), warn: mock() };
  const request = new Request("http://protocols/v1/bluesky/discover");
  for (const message of [
    "Discovery session expired",
    "Invalid discovery request",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- ordered calls verify that only the malformed request adds a warning.
    await expect(
      observeRequest("bluesky.discover", request, "test", logger, () =>
        Promise.reject(new ProtocolError("invalid_input", message))
      )
    ).rejects.toThrow(message);
  }
  expect(logger.debug).toHaveBeenCalledTimes(1);
  expect(logger.warn).toHaveBeenCalledTimes(1);
});

test("expected restricted responses in request handler log at debug instead of warn", async () => {
  const logger = { debug: mock(), error: mock(), info: mock(), warn: mock() };
  const request = new Request("http://protocols/v1/bluesky/profile");
  await expect(
    observeRequest("bluesky.profile", request, "test-restricted", logger, () =>
      Promise.reject(
        new ProtocolError(
          "restricted",
          "This account requires an adult-content opt-in"
        )
      )
    )
  ).rejects.toThrow("adult-content opt-in");
  expect(logger.debug).toHaveBeenCalledTimes(1);
  expect(logger.warn).not.toHaveBeenCalled();
});

test("expected restrictions and retry scheduling do not duplicate upstream outage warnings", () => {
  const logger = { debug: mock(), error: mock(), info: mock(), warn: mock() };
  const observe = createProtocolObserver(logger);
  observe({
    code: "restricted",
    durationMs: 5,
    operation: "app.bsky.feed.getFeed",
    outcome: "error",
  });
  observe({
    code: "unavailable",
    durationMs: 0,
    operation: "read.retry",
    outcome: "error",
  });
  expect(logger.warn).not.toHaveBeenCalled();
  expect(logger.debug).toHaveBeenCalledTimes(2);
});

test("upstream outages retain metrics but aggregate repeated warnings in a bounded cooldown", () => {
  let now = 0;
  const logger = { debug: mock(), error: mock(), info: mock(), warn: mock() };
  const observe = createProtocolObserver(logger, () => now);
  const failure = {
    code: "unavailable" as const,
    durationMs: 10,
    operation: "app.bsky.feed.getFeed",
    outcome: "error" as const,
  };
  for (let index = 0; index < 100; index += 1) {
    observe(failure);
  }
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.debug).toHaveBeenCalledTimes(99);
  now = 30_001;
  observe(failure);
  expect(logger.warn).toHaveBeenCalledTimes(2);
  expect(logger.warn.mock.calls[1]?.[0]).toMatchObject({ suppressed: 99 });
  observe({ ...failure, operation: "app.bsky.feed.getPosts" });
  expect(logger.warn).toHaveBeenCalledTimes(3);
  expect(logger.warn.mock.calls[2]?.[0]).toMatchObject({ source: "bluesky" });
  observe({ ...failure, operation: "worker.transport.mastodon.tag" });
  expect(logger.warn.mock.calls[3]?.[0]).toMatchObject({ source: "mastodon" });
});
