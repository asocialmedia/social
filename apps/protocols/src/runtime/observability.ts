import { ProtocolError } from "@asm/protocols/contracts";
import type { ProtocolObserver } from "@asm/protocols/contracts";
import {
  context,
  metrics,
  propagation,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";

export interface ProtocolLogger {
  debug: (fields: Record<string, unknown>, message: string) => void;
  info: (fields: Record<string, unknown>, message: string) => void;
  warn: (fields: Record<string, unknown>, message: string) => void;
  error: (fields: Record<string, unknown>, message: string) => void;
}

const meter = metrics.getMeter("asm-protocols");
const upstreamDuration = meter.createHistogram(
  "asm.protocols.upstream.duration",
  { unit: "ms" }
);
const upstreamRequests = meter.createCounter("asm.protocols.upstream.requests");
const requestDuration = meter.createHistogram(
  "asm.protocols.request.duration",
  { unit: "ms" }
);

const deferredWarmups = meter.createCounter(
  "asm.protocols.discovery.warmup.deferred"
);

export function createDiscoveryWarmupFailureReporter(
  logger: ProtocolLogger,
  now = Date.now
) {
  let lastWarningAt: number | undefined;
  return (error?: unknown) => {
    if (
      error instanceof ProtocolError &&
      (error.code === "capacity" || error.code === "rate_limited")
    ) {
      deferredWarmups.add(1, { code: error.code });
      logger.debug(
        { code: error.code, event: "discovery.inventory.warmup_deferred" },
        "Discovery inventory warmup deferred by backoff"
      );
      return;
    }
    const at = now();
    if (lastWarningAt !== undefined && at - lastWarningAt < 30_000) {
      return;
    }
    lastWarningAt = at;
    logger.warn(
      {
        event: "discovery.inventory.warmup_failed",
        ...(error instanceof ProtocolError ? { code: error.code } : {}),
        ...(error instanceof Error && error.name === "TimeoutError"
          ? { code: "timeout" }
          : {}),
      },
      "Discovery inventory warmup failed"
    );
  };
}

export function createProtocolObserver(
  logger: ProtocolLogger,
  now = Date.now
): ProtocolObserver {
  const failures = new Map<string, { at: number; suppressed: number }>();
  return (diagnostic) => {
    const source = diagnostic.operation.startsWith("worker.transport.mastodon.")
      ? "mastodon"
      : "bluesky";
    const attributes = {
      operation: diagnostic.operation,
      outcome: diagnostic.outcome,
      source,
    };
    upstreamDuration.record(diagnostic.durationMs, attributes);
    upstreamRequests.add(1, attributes);
    const fields = { ...diagnostic, source };
    if (diagnostic.outcome === "error") {
      if (
        diagnostic.code === "restricted" ||
        diagnostic.code === "capacity" ||
        (diagnostic.code === "invalid_input" &&
          diagnostic.operation.endsWith("app.bsky.actor.getProfile")) ||
        diagnostic.operation === "read.retry"
      ) {
        logger.debug(fields, "Protocol source skipped or retry scheduled");
        return;
      }
      const key = `${diagnostic.operation}:${diagnostic.code ?? "unknown"}`;
      const previous = failures.get(key);
      if (previous && now() - previous.at < 30_000) {
        previous.suppressed += 1;
        logger.debug(
          fields,
          "Protocol upstream request failed during cooldown"
        );
        return;
      }
      if (failures.size >= 128 && !previous) {
        failures.delete(failures.keys().next().value ?? "");
      }
      failures.set(key, { at: now(), suppressed: 0 });
      logger.warn(
        { ...fields, suppressed: previous?.suppressed ?? 0 },
        "Protocol upstream request failed"
      );
    } else {
      logger.debug(fields, "Protocol upstream request completed");
    }
  };
}

export function requestId(request: Request): string {
  const supplied = request.headers.get("x-request-id");
  return supplied && /^[A-Za-z0-9._-]{1,96}$/.test(supplied)
    ? supplied
    : crypto.randomUUID();
}

let successes = 0;

export function observeRequest<T>(
  operation: string,
  request: Request,
  id: string,
  logger: ProtocolLogger,
  read: () => Promise<T>,
  options: { isDeferredError?: (error: unknown) => boolean } = {}
): Promise<T> {
  const parent = propagation.extract(context.active(), request.headers, {
    get: (headers, key) => headers.get(key) ?? undefined,
    keys: (headers) => [...headers.keys()],
  });
  const tracer = trace.getTracer("asm-protocols");
  const startedAt = performance.now();
  return tracer.startActiveSpan(
    operation,
    {
      attributes: {
        "asm.request.id": id,
        "http.request.method": request.method,
      },
    },
    parent,
    async (span) => {
      const spanContext = span.spanContext();
      const correlation = {
        operation,
        requestId: id,
        span_id: spanContext.spanId,
        trace_id: spanContext.traceId,
      };
      let outcome = "success";
      try {
        const result = await read();
        span.setStatus({ code: SpanStatusCode.OK });
        successes += 1;
        const log = successes % 100 === 1 ? logger.info : logger.debug;
        log.call(
          logger,
          { ...correlation, durationMs: performance.now() - startedAt },
          "Protocol request completed"
        );
        return result;
      } catch (error) {
        const cancelled =
          request.signal.aborted &&
          (error === request.signal.reason ||
            (error instanceof ProtocolError && error.code === "cancelled") ||
            (error instanceof Error && error.name === "AbortError"));
        let failure = error;
        if (cancelled) {
          failure = new ProtocolError("cancelled", "Request cancelled");
        } else if (error instanceof Error && error.name === "TimeoutError") {
          failure = new ProtocolError(
            "unavailable",
            "Protocol read timed out",
            2
          );
        }
        const code =
          failure instanceof ProtocolError ? failure.code : "internal";
        const deferred = options.isDeferredError?.(error) === true;
        const rateLimited = code === "rate_limited";
        const restricted = code === "restricted";
        const rejectedProfile =
          operation === "bluesky.profile" &&
          failure instanceof ProtocolError &&
          code === "invalid_input" &&
          ["Public read failed", "Public resource is cooling down"].includes(
            failure.message
          );
        const expected =
          deferred || cancelled || rateLimited || restricted || rejectedProfile;
        outcome = "error";
        let message = "Protocol request failed";
        if (deferred) {
          outcome = "deferred";
          message = "Protocol request deferred";
        } else if (cancelled) {
          outcome = "cancelled";
          message = "Protocol request cancelled";
        } else if (rateLimited) {
          outcome = "rate_limited";
          message = "Protocol request rate limited";
        }
        span.setAttribute("asm.request.outcome", outcome);
        span.setStatus({
          code: expected ? SpanStatusCode.UNSET : SpanStatusCode.ERROR,
          message: deferred ? "deferred" : code,
        });
        const expiredCursor =
          error instanceof ProtocolError &&
          error.code === "invalid_input" &&
          [
            "Discovery session expired",
            "Discovery session needs refreshing",
          ].includes(error.message);
        const log = expiredCursor || expected ? logger.debug : logger.warn;
        let reason = "Unexpected protocol failure";
        if (deferred) {
          reason = "Hydration durably rescheduled";
        } else if (failure instanceof ProtocolError) {
          reason = failure.message;
        } else if (error instanceof Error) {
          // Preserve the real cause instead of a generic internal marker.
          reason = `${error.name}: ${error.message}`.slice(0, 300);
        }
        log.call(
          logger,
          {
            ...correlation,
            code: deferred ? "deferred" : code,
            durationMs: performance.now() - startedAt,
            // Include error shape for triage without leaking payloads.
            ...(error instanceof Error
              ? { errorName: error.name }
              : { errorName: "unknown" }),
            reason,
          },
          message
        );
        throw failure;
      } finally {
        requestDuration.record(performance.now() - startedAt, {
          operation,
          outcome,
        });
        span.end();
      }
    }
  );
}
