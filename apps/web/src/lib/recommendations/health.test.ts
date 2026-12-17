import { expect, mock, test } from "bun:test";

const warn = mock(() => {});
const info = mock(() => {});
mock.module("@asm/logger", () => ({ createLogger: () => ({ info, warn }) }));
const { reportRecommendationHealth } = await import("./health");

test("outages do not flood logs under concurrent demand and a successful recovery is recorded once", () => {
  for (let index = 0; index < 1000; index += 1) {
    reportRecommendationHealth("native-feed", false);
  }
  expect(warn).toHaveBeenCalledTimes(1);
  reportRecommendationHealth("native-feed", true);
  reportRecommendationHealth("native-feed", true);
  expect(info).toHaveBeenCalledTimes(1);
  reportRecommendationHealth("native-feed", false);
  expect(warn).toHaveBeenCalledTimes(1);
  for (let index = 0; index < 100; index += 1) {
    reportRecommendationHealth("native-feed", true);
    reportRecommendationHealth("native-feed", false);
  }
  expect(warn).toHaveBeenCalledTimes(1);
  expect(info).toHaveBeenCalledTimes(1);
});

test("cancelled viewer reads do not mark a recommendation source unhealthy", () => {
  warn.mockClear();
  reportRecommendationHealth(
    "suggestions",
    false,
    new DOMException("Cancelled", "AbortError"),
    AbortSignal.abort()
  );
  expect(warn).not.toHaveBeenCalled();
  reportRecommendationHealth(
    "suggestions",
    false,
    new Error("Storage unavailable")
  );
  expect(warn).toHaveBeenCalledTimes(1);
});

test("a Next response disconnect does not trigger a source outage", () => {
  warn.mockClear();
  reportRecommendationHealth(
    "bluesky-suggestions",
    false,
    Object.assign(new Error("Client disconnected"), { name: "ResponseAborted" })
  );
  expect(warn).not.toHaveBeenCalled();
});
