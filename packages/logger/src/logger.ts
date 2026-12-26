import type { Writable } from "node:stream";

import { trace } from "@opentelemetry/api";
import pino from "pino";
import pretty from "pino-pretty";

import {
  buildOpenObserveAuth,
  getOtlpEndpoints,
  readOtelConfig,
  resolveLogStreamName,
} from "./otel-config";
import { createOtlpLogDestination } from "./otlp-log-destination";
import { redactLogLine } from "./redaction";

export type Logger = pino.Logger;

export interface LoggerOptions {
  level?: pino.LevelWithSilent | string;
  name?: string;
  otlpEndpoint?: string;
  otlpHeaders?: Record<string, string>;
  pretty?: boolean;
  serviceName?: string;
}

function parseOtlpHeaders(value: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!value) {
    return headers;
  }
  for (const pair of value.split(",")) {
    const [key, ...rest] = pair.split("=");
    if (key) {
      headers[key.trim()] = rest.join("=").trim();
    }
  }
  return headers;
}

function bindTraceContext(): Record<string, unknown> {
  try {
    const span = trace.getActiveSpan();
    if (!span) {
      return {};
    }
    const spanContext = span.spanContext();
    return {
      span_id: spanContext.spanId,
      trace_flags: spanContext.traceFlags,
      trace_id: spanContext.traceId,
    };
  } catch {
    return {};
  }
}

const sharedDestinationsKey = Symbol.for("@asm/logger/shared-destinations");
const loggerGlobals = globalThis as typeof globalThis & {
  [sharedDestinationsKey]?: {
    otlp: Map<string, Writable>;
    stdout?: pino.DestinationStream;
  };
};

function getSharedDestinations() {
  loggerGlobals[sharedDestinationsKey] ??= {
    otlp: new Map<string, Writable>(),
  };
  return loggerGlobals[sharedDestinationsKey];
}

function getSharedOtlpDestination(options: {
  endpoint: string;
  headers: Record<string, string>;
  serviceName?: string;
}): Writable {
  const shared = getSharedDestinations();
  const sortedHeaders = Object.keys(options.headers)
    .toSorted()
    .map((key) => [key, options.headers[key]]);
  const cacheKey = JSON.stringify([options.endpoint, sortedHeaders]);
  let destination = shared.otlp.get(cacheKey);
  if (!destination || destination.writableEnded || destination.destroyed) {
    destination = createOtlpLogDestination({
      batchSize: 100,
      endpoint: options.endpoint,
      flushIntervalMs: process.env.NODE_ENV === "production" ? 5000 : 2000,
      headers: options.headers,
      serviceName: options.serviceName,
    });
    shared.otlp.set(cacheKey, destination);
  }
  return destination;
}

function getSharedStdoutDestination(): pino.DestinationStream {
  const shared = getSharedDestinations();
  shared.stdout ??= pino.destination(1);
  return shared.stdout;
}

function buildStreams(options: LoggerOptions): pino.DestinationStream[] {
  const streams: pino.DestinationStream[] = [];

  if (options.otlpEndpoint) {
    streams.push(
      getSharedOtlpDestination({
        endpoint: options.otlpEndpoint,
        headers: options.otlpHeaders ?? {},
        serviceName: options.serviceName,
      })
    );
  }

  if (options.pretty) {
    streams.push(
      pretty({
        colorize: true,
        ignore: "pid,hostname",
        translateTime: "SYS:HH:MM:ss.l",
      })
    );
  } else {
    streams.push(getSharedStdoutDestination());
  }

  return streams;
}

// Creates a pino logger. In production, logs are streamed to stdout as JSON
// and optionally shipped to OpenObserve via a shared OTLP destination. In dev
// the output is human-readable via pino-pretty.
export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? process.env.LOG_LEVEL ?? "info";

  const disabled =
    process.env.OTEL_SDK_DISABLED === "true" ||
    process.env.OPENOBSERVE_ENABLED === "false";
  const explicitEndpoint = Boolean(
    process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT ??
    process.env.OPENOBSERVE_LOGS_ENDPOINT ??
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT ??
    process.env.OPENOBSERVE_ENDPOINT ??
    process.env.ZO_ENDPOINT
  );
  const otelLogEnabled =
    !disabled && (explicitEndpoint || readOtelConfig().enabled);
  const endpoints = getOtlpEndpoints();
  const endpoint =
    options.otlpEndpoint ??
    (otelLogEnabled
      ? (process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT ??
        process.env.OPENOBSERVE_LOGS_ENDPOINT ??
        endpoints.logs)
      : undefined);

  const auth = buildOpenObserveAuth();
  // Route pino logs to the same OpenObserve stream the SDK exporters use so
  // every signal lands in the project's organized stream (asm_auth_logs,
  // asm_web_logs, ...) instead of the "default" one.
  const streamName = resolveLogStreamName();
  const resolved: LoggerOptions = {
    ...options,
    otlpEndpoint: endpoint,
    otlpHeaders: {
      ...(streamName ? { "stream-name": streamName } : {}),
      ...(auth ? { Authorization: auth } : {}),
      ...parseOtlpHeaders(process.env.OTEL_EXPORTER_OTLP_HEADERS),
      ...options.otlpHeaders,
    },
    pretty: options.pretty ?? process.env.NODE_ENV === "development",
  };

  const serviceName = resolved.serviceName ?? "app";

  const streams = buildStreams(resolved);
  const destination =
    streams.length === 1
      ? streams[0]
      : pino.multistream(streams.map((stream) => ({ level: "trace", stream })));

  return pino(
    {
      base: { service: serviceName },
      hooks: { streamWrite: redactLogLine },
      formatters: {
        log(object) {
          return { ...object, ...bindTraceContext() };
        },
      },
      level: level as pino.Level,
      name: resolved.name ?? serviceName,
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination
  );
}

let defaultAuthLogger: Logger | undefined;

// Default logger instance for the auth service, initialized lazily on first use
// so importing @asm/logger never spawns unused OTLP batch timers.
export const logger: Logger = new Proxy({} as Logger, {
  get(_target, prop) {
    defaultAuthLogger ??= createLogger({ serviceName: "auth" });
    const value = Reflect.get(defaultAuthLogger, prop);
    return typeof value === "function" ? value.bind(defaultAuthLogger) : value;
  },
  set(_target, prop, value: unknown) {
    defaultAuthLogger ??= createLogger({ serviceName: "auth" });
    return Reflect.set(defaultAuthLogger, prop, value);
  },
});
