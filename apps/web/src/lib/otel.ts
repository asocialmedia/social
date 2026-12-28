import {
  isExpectedNextNavigation,
  requestNetworkErrorCodes,
} from "./request-error";

// Edge-runtime safe. @asm/logger is Node-only (uses node:stream / process.stderr)
// so it is imported lazily inside initWebTelemetry, which is itself only
// reached on the Node.js runtime. Statically importing it here would pull the
// Node module into the Edge (proxy/middleware) bundle and fail to compile.

// Supports both pino calling conventions: structured (obj, message) and the
// plain console-style (message) used by forwarded console output.
type LogFn = ((obj: object, message?: string) => void) &
  ((message: string) => void);

interface PinoLogger {
  debug: LogFn;
  error: LogFn;
  info: LogFn;
  warn: LogFn;
}

// Next can load instrumentation and route handlers from different bundles.
// Both must resolve the same process logger without installing a second exporter.
const runtime = globalThis as typeof globalThis & {
  __asmWebLogger?: PinoLogger;
};

function stringifyArg(arg: unknown): string {
  if (typeof arg === "string") {
    return arg;
  }
  if (arg instanceof Error) {
    return arg.stack ?? `${arg.name}: ${arg.message}`;
  }
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function toMessage(args: unknown[]): string {
  return args.map(stringifyArg).join(" ");
}

type ConsoleMethod = "debug" | "error" | "info" | "log" | "warn";
type LogMethod = "debug" | "error" | "info" | "warn";

const CONSOLE_TO_PINO: Record<ConsoleMethod, LogMethod> = {
  debug: "debug",
  error: "error",
  info: "info",
  log: "info",
  warn: "warn",
};

// Dependency chatter that carries no diagnostic value and would otherwise
// dominate the warn stream. Deliberately tiny and exact-substring: a broad
// pattern here would swallow real warnings.
const IGNORED_CONSOLE_MESSAGES = [
  // Satori (@vercel/og, used by the opengraph-image routes) emits this for any
  // element carrying a stacking hint. The OG cards render correctly; the
  // library simply cannot honour `z-index`. It fired on every OG request and
  // was the single largest WARN source in asm_web_logs.
  "`z-index` is currently not supported.",
];

function isIgnoredConsoleMessage(message: string): boolean {
  return IGNORED_CONSOLE_MESSAGES.some((needle) => message.includes(needle));
}

function parseUpstreamImageFailure(
  message: string,
  networkErrorCodes: string[]
): {
  failureKind?: "http_error" | "network_error" | "timeout";
  isUpstreamImageFailure: boolean;
  upstreamHost?: string;
  upstreamStatus?: number;
} {
  const match =
    /(?:^|\s)upstream image response (?<kind>failed|timed out)(?: for (?<url>https?:\/\/[^\s]+)(?: (?<status>\d{3}))?)?/u.exec(
      message
    );
  if (!match) {
    return { isUpstreamImageFailure: false };
  }
  const kind = match.groups?.kind;
  const rawStatus = match.groups?.status;
  const parsedStatus = rawStatus ? Number(rawStatus) : undefined;
  const upstreamStatus =
    parsedStatus !== undefined &&
    Number.isInteger(parsedStatus) &&
    parsedStatus >= 400 &&
    parsedStatus <= 599
      ? parsedStatus
      : undefined;
  let failureKind: "http_error" | "network_error" | "timeout" = "http_error";
  if (kind === "timed out") {
    failureKind = "timeout";
  } else if (networkErrorCodes.length) {
    failureKind = "network_error";
  }
  const url = match.groups?.url;
  let upstreamHost: string | undefined;
  if (url) {
    try {
      upstreamHost = new URL(url).hostname;
    } catch {
      upstreamHost = undefined;
    }
  }
  return {
    failureKind,
    isUpstreamImageFailure: true,
    ...(upstreamHost ? { upstreamHost } : {}),
    ...(upstreamStatus === undefined ? {} : { upstreamStatus }),
  };
}

export function emitForwardedConsoleLog(
  logger: PinoLogger,
  method: ConsoleMethod,
  args: unknown[]
): void {
  const message = toMessage(args);
  if (isIgnoredConsoleMessage(message)) {
    return;
  }
  const networkErrorCodes =
    method === "error" ? requestNetworkErrorCodes(args) : [];
  const { failureKind, isUpstreamImageFailure, upstreamHost, upstreamStatus } =
    method === "error"
      ? parseUpstreamImageFailure(message, networkErrorCodes)
      : { isUpstreamImageFailure: false };
  if (
    isUpstreamImageFailure &&
    upstreamHost === "cdn.bsky.app" &&
    upstreamStatus === 404
  ) {
    logger.info(
      { failureKind, upstreamHost, upstreamStatus },
      "Bluesky image no longer available"
    );
    return;
  }
  if (isUpstreamImageFailure) {
    logger.warn(
      {
        ...(failureKind ? { failureKind } : {}),
        ...(networkErrorCodes.length ? { networkErrorCodes } : {}),
        ...(upstreamHost ? { upstreamHost } : {}),
        ...(upstreamStatus === undefined ? {} : { upstreamStatus }),
      },
      "Upstream image optimization fetch failed"
    );
    return;
  }
  const [error] = args;
  if (
    method === "error" &&
    args.length === 1 &&
    error instanceof Error &&
    error.message === "aborted" &&
    "code" in error &&
    error.code === "ECONNRESET" &&
    error.stack?.includes("at abortIncoming (node:internal/http/server:")
  ) {
    logger.info(
      { event: "web.request_aborted", networkErrorCodes },
      "Incoming HTTP request disconnected"
    );
    return;
  }
  if (networkErrorCodes.length) {
    logger.error(
      { detail: message.slice(0, 200), networkErrorCodes },
      "Web dependency connection failed"
    );
    return;
  }
  logger[CONSOLE_TO_PINO[method]](message);
}

// Forwards the Next.js server's console output into the pino logger (and thus
// OpenObserve under the configured stream, e.g. asm_web_logs). The original
// console methods still run so terminal output and Dokploy logs are unchanged.
function forwardConsoleOutput(logger: PinoLogger): void {
  const consoleRef = console as Record<
    ConsoleMethod,
    (...args: unknown[]) => void
  >;

  for (const method of Object.keys(CONSOLE_TO_PINO) as ConsoleMethod[]) {
    const original = consoleRef[method]?.bind(console);
    if (!original) {
      continue;
    }
    consoleRef[method] = (...args: unknown[]) => {
      original(...args);
      emitForwardedConsoleLog(logger, method, args);
    };
  }
}

// Boots the web app's OpenTelemetry stack: traces, metrics and logs ship to
// OpenObserve under the asm_web_* streams. Safe to call repeatedly; only runs
// on the Node.js server runtime and only when an OTLP endpoint is configured
// (so `next build` stays offline, unset environments are no-ops, and the Edge
// runtime never touches the Node-only @asm/logger module).
export async function initWebTelemetry(): Promise<
  (() => Promise<void>) | undefined
> {
  if (runtime.__asmWebLogger || process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  const endpoint =
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT ??
    process.env.OPENOBSERVE_ENDPOINT ??
    process.env.ZO_ENDPOINT;
  if (!endpoint) {
    return;
  }

  const { createLogger, initTelemetry } = await import("@asm/logger");
  const logger = createLogger({
    level: process.env.LOG_LEVEL ?? "info",
    serviceName: "web",
  });
  const telemetry = initTelemetry({
    serviceName: "web",
    shouldDropSpan: (span) =>
      span.attributes["next.span_type"] ===
        "ResolveMetadata.generateMetadata" &&
      isExpectedNextNavigation(span.status.message),
    version: "1.1.85",
  });

  runtime.__asmWebLogger = logger;
  forwardConsoleOutput(logger);

  return () => telemetry.shutdown();
}

export function getWebLogger(): PinoLogger | undefined {
  return runtime.__asmWebLogger;
}
