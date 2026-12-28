import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import {
  emitForwardedConsoleLog,
  getWebLogger,
  initWebTelemetry,
} from "./otel";

const ORIGINAL_CONSOLE = { ...console };

function captureConsole(method: "error" | "warn" | "info" | "log" | "debug") {
  const calls: unknown[][] = [];
  const original = console[method].bind(console);
  console[method] = (...args: unknown[]) => {
    calls.push(args);
  };
  return {
    calls,
    restore: () => {
      console[method] = original;
    },
  };
}

let oldFetch: typeof fetch | undefined;
let posted: { body: string; headers: Record<string, string>; url: string }[];

beforeEach(() => {
  delete (process.env as Record<string, string | undefined>)
    .OTEL_EXPORTER_OTLP_ENDPOINT;
  delete (process.env as Record<string, string | undefined>).PNPM_HOME;
  process.env.NEXT_RUNTIME = "nodejs";
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://o11y.test/api/default";
  process.env.OPENOBSERVE_LOG_STREAM = "asm_web_logs";
  process.env.OPENOBSERVE_USER = "dev@example.com";
  process.env.OPENOBSERVE_PASSWORD = "secret";

  posted = [];
  oldFetch = globalThis.fetch;
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    posted.push({
      body: String(init?.body ?? ""),
      headers: (init?.headers ?? {}) as Record<string, string>,
      url: String(url),
    });
    return Promise.resolve(Response.json({ code: 200 }, { status: 200 }));
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = oldFetch ?? globalThis.fetch;
  console.error = ORIGINAL_CONSOLE.error;
  console.warn = ORIGINAL_CONSOLE.warn;
  console.info = ORIGINAL_CONSOLE.info;
  console.log = ORIGINAL_CONSOLE.log;
  console.debug = ORIGINAL_CONSOLE.debug;
  delete (process.env as Record<string, string | undefined>).NEXT_RUNTIME;
});

describe("web telemetry", () => {
  test("is a no-op on non-node runtimes", async () => {
    process.env.NEXT_RUNTIME = "edge";
    await initWebTelemetry();
    expect(getWebLogger()).toBeUndefined();
  });

  test("is a no-op without an OTLP endpoint", async () => {
    delete (process.env as Record<string, string | undefined>)
      .OTEL_EXPORTER_OTLP_ENDPOINT;
    await initWebTelemetry();
    expect(getWebLogger()).toBeUndefined();
  });

  test("boots the logger and forwards console.error as a log", async () => {
    const { calls, restore } = captureConsole("error");
    const shutdownTelemetry = await initWebTelemetry();
    expect(typeof shutdownTelemetry).toBe("function");
    expect(getWebLogger()).toBeDefined();
    const routeBundle: typeof import("./otel") = await import(
      `./otel.ts?route=${crypto.randomUUID()}`
    );
    expect(routeBundle.getWebLogger()).toBe(getWebLogger());
    expect(await routeBundle.initWebTelemetry()).toBeUndefined();

    console.error("boom", new Error("kaboom"));

    // Let the batching OTLP destination flush (2s interval).
    await Bun.sleep(2100);

    restore();

    expect(calls.length).toBe(1);
    const exported = posted.find((entry) => entry.url.includes("/v1/logs"));
    expect(exported).toBeDefined();
    if (exported) {
      expect(exported.url).toContain("/v1/logs");
      expect(exported.body).toContain("boom");
      expect(exported.body).toContain("kaboom");
      expect(exported.headers["stream-name"]).toBe("asm_web_logs");
    }
    await shutdownTelemetry?.();
  });

  test("downgrades external next/image upstream failures to warn and keeps detail on dependency errors", () => {
    const logger = {
      debug: mock(),
      error: mock(),
      info: mock(),
      warn: mock(),
    };
    emitForwardedConsoleLog(logger, "error", [
      "⨯ upstream image response failed for https://cdn.bsky.app/img/avatar/private 404",
    ]);
    expect(logger.info).toHaveBeenCalledWith(
      {
        failureKind: "http_error",
        upstreamHost: "cdn.bsky.app",
        upstreamStatus: 404,
      },
      "Bluesky image no longer available"
    );
    const cdnError = new AggregateError(
      [
        Object.assign(new Error("connect ENETUNREACH"), {
          code: "ENETUNREACH",
        }),
        Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }),
      ],
      "connect failed"
    );
    emitForwardedConsoleLog(logger, "error", [
      "⨯ upstream image response failed for https://cdn.bsky.app/img/avatar/plain/did:plc:example/cid?w=48",
      cdnError,
    ]);
    emitForwardedConsoleLog(logger, "error", [
      "⨯ upstream image response timed out for https://cdn.bsky.app/img/avatar/plain/did:plc:example/cid",
    ]);
    emitForwardedConsoleLog(logger, "error", [
      "⨯ upstream image response failed for https://cdn.bsky.app/img/avatar/plain/did:plc:example/cid 502",
    ]);
    expect(logger.warn).toHaveBeenNthCalledWith(
      1,
      {
        failureKind: "network_error",
        networkErrorCodes: ["ENETUNREACH", "ETIMEDOUT"],
        upstreamHost: "cdn.bsky.app",
      },
      "Upstream image optimization fetch failed"
    );
    expect(logger.warn).toHaveBeenNthCalledWith(
      2,
      { failureKind: "timeout", upstreamHost: "cdn.bsky.app" },
      "Upstream image optimization fetch failed"
    );
    expect(logger.warn).toHaveBeenNthCalledWith(
      3,
      {
        failureKind: "http_error",
        upstreamHost: "cdn.bsky.app",
        upstreamStatus: 502,
      },
      "Upstream image optimization fetch failed"
    );
    expect(logger.error).not.toHaveBeenCalled();

    const redisError = Object.assign(new Error("connect ECONNREFUSED"), {
      code: "ECONNREFUSED",
    });
    emitForwardedConsoleLog(logger, "error", [
      "Redis connection failed",
      redisError,
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      {
        detail: expect.stringContaining("Redis connection failed"),
        networkErrorCodes: ["ECONNREFUSED"],
      },
      "Web dependency connection failed"
    );
  });

  test("distinguishes a disconnected incoming request from an upstream socket reset", () => {
    const logger = {
      debug: mock(),
      error: mock(),
      info: mock(),
      warn: mock(),
    };
    const incoming = Object.assign(new Error("aborted"), {
      code: "ECONNRESET",
      stack:
        "Error: aborted\n    at abortIncoming (node:internal/http/server:943:17)",
    });
    const upstream = Object.assign(new Error("aborted"), {
      code: "ECONNRESET",
      stack:
        "Error: aborted\n    at Socket.socketCloseListener (node:_http_client:485:14)",
    });

    emitForwardedConsoleLog(logger, "error", [incoming]);
    emitForwardedConsoleLog(logger, "error", [upstream]);

    expect(logger.info).toHaveBeenCalledWith(
      { event: "web.request_aborted", networkErrorCodes: ["ECONNRESET"] },
      "Incoming HTTP request disconnected"
    );
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      {
        detail: expect.stringContaining("node:_http_client"),
        networkErrorCodes: ["ECONNRESET"],
      },
      "Web dependency connection failed"
    );
  });
});
