import { expect, test } from "bun:test";

import { TracerProvider } from "@opentelemetry/sdk-trace";
import pino from "pino";

import { sanitizeSpan, redactLogLine } from "./redaction";

test("sanitizes structured logs and final message text before fanout", () => {
  let line = "";
  const logger = pino(
    { hooks: { streamWrite: redactLogLine } },
    {
      write(value) {
        line = value;
      },
    }
  );
  logger.child({ access_token: "private-child" }).info(
    {
      request: {
        headers: { Authorization: "private-header" },
        rows: [
          { passwordHash: "private-password", searchQuery: "private-query" },
        ],
      },
      route: "/reset?token=private-link",
      trace_id: "trace-123",
    },
    "contact %s using %s or %s",
    "private-user@example.com",
    "Bearer private-token",
    "postgres://private-db"
  );
  expect(line).not.toContain("private-");
  expect(JSON.parse(line)).toMatchObject({
    trace_id: "trace-123",
    route: "/reset?[REDACTED]",
  });
  expect(redactLogLine("private-invalid")).not.toContain("private");
});

test("trace export strips database text, exceptions and request secrets without modifying live spans", async () => {
  const provider = new TracerProvider({
    spanProcessors: [
      {
        onStart() {},
        onEnd(span) {
          const clean = sanitizeSpan(span);
          expect(clean.spanContext().spanId).toBe(span.spanContext().spanId);
          expect(span.attributes["db.statement"]).toBe("private-sql");
          expect(clean.attributes).toEqual({
            "http.route": "/reset-password/[REDACTED]",
          });
          expect(
            JSON.stringify([
              clean.name,
              clean.events,
              clean.status,
              clean.links,
            ])
          ).not.toContain("private-");
        },
        shutdown: () => Promise.resolve(),
        forceFlush: () => Promise.resolve(),
      },
    ],
  });
  const span = provider
    .getTracer("fixture")
    .startSpan("GET /verify-email/private-token?code=private-code");
  span.setAttributes({
    "db.statement": "private-sql",
    "deletion.receipt": "private-status",
    "deletion.proof": "private-authorization",
    masterKeyHash: "private-material",
    "http.route": "/reset-password/private-code",
    "http.request.header.cookie": "private-cookie",
  });
  span.setStatus({ code: 2, message: "private-status" });
  span.recordException(new Error("private-exception"));
  span.addLink({
    context: span.spanContext(),
    attributes: { password: "private-login" },
  });
  span.end();
  await provider.shutdown();
});

test("receipt lookups and confirmation proofs stay out of logs even after interpolation", () => {
  const receipt = "bd".repeat(32);
  const nonce = "1767000000000.00000000-0000-4000-8000-000000000000";
  const proof = `${nonce}.${"ef".repeat(32)}`;
  const traceId = "01".repeat(16);
  const line = redactLogLine(
    JSON.stringify({
      msg: `confirmed ${proof} with ${receipt}`,
      nested: {
        receiptCode: "private-value",
        proof: "private-proof",
        masterKeyHash: "private-key",
      },
      traceId,
    })
  );
  expect(line).not.toContain(receipt);
  expect(line).not.toContain(nonce);
  expect(line).not.toContain("private-");
  expect(JSON.parse(line)).toMatchObject({
    traceId,
    msg: "confirmed [REDACTED] with [REDACTED]",
  });
});
