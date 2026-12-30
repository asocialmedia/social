import { expect, mock, test } from "bun:test";

const recordMetrics = mock(() => {});

// The Redis-backed limiter handles connection failures itself. Inject an
// unexpected limiter rejection to exercise the route's final error boundary.
mock.module("@asm/db", () => ({
  consumeRateLimit: () => Promise.reject(new Error("unexpected limiter error")),
}));
mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({ result: { user: { id: "user-1" } } }),
}));
mock.module("@/lib/messages/search-client-metrics", () => ({
  recordMessageSearchClientMetrics: recordMetrics,
}));

const { POST } = await import("./route");

test("returns a 503 without recording when the limiter unexpectedly rejects", async () => {
  const response = await POST(
    new Request("http://localhost/api/messages/search/telemetry", {
      body: JSON.stringify({ events: [{ durationMs: 1, event: "long-task" }] }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
  );

  expect(response.status).toBe(503);
  expect(recordMetrics).not.toHaveBeenCalled();
});
