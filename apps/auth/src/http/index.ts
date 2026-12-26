import type { AnyRouter } from "@trpc/server";
import type {
  FetchCreateContextFn,
  fetchRequestHandler,
} from "@trpc/server/adapters/fetch";

import type { Security, SecurityDecision } from "../security";
import { securityHeaders } from "../security";

export interface AuthInstance {
  api: {
    getSession: (opts: { headers: Headers }) => Promise<unknown>;
  };
  handler: (request: Request) => Promise<Response>;
}

export interface HttpLogger {
  debug: (obj: Record<string, unknown>, msg?: string) => void;
  error: (obj: Record<string, unknown>, msg?: string) => void;
  info: (obj: Record<string, unknown>, msg?: string) => void;
  warn: (obj: Record<string, unknown>, msg?: string) => void;
}

export interface HttpHandlerDeps {
  appRouter: AnyRouter;
  authInstance: AuthInstance;
  createContext: FetchCreateContextFn<AnyRouter>;
  getClientIp?: (request: Request) => string;
  logger?: HttpLogger;
  security?: Security;
  trpcFetchHandler: typeof fetchRequestHandler;
}

const TRPC_AUTH_PATHS = [
  "/api/auth/pending-signup",
  "/api/auth/pending-verify",
  "/api/auth/pending-resend",
];

// Matches better-auth's provider callback endpoints
// (/api/auth/callback/google, /api/auth/callback/reddit, ...).
const OAUTH_CALLBACK_PATTERN = /^\/api\/auth\/callback\/[a-z-]+$/;

// The Dockerfile's HEALTHCHECK, every 30 seconds against a healthy container.
const HEALTH_PROBE_PATH = "/api/health";
const SESSION_PATH = "/api/auth/get-session";

// Same-origin hint the native app sets on every request (see
// apps/mobile/src/lib/installation/install-token.ts). Not a credential: it only tags the
// request so MOBILE and WEB traffic are separable in the shared logs.
const CLIENT_PLATFORM_HEADER = "x-asm-client";
const CLIENT_PLATFORM_MOBILE = "mobile";

/** A health probe that passed is infrastructure chatter, not a request. */
function isRoutineHealthProbe(pathname: string, status: number): boolean {
  return pathname === HEALTH_PROBE_PATH && status < 400;
}

/** Routine session checks succeed constantly (20-30x/sec); bundle them to keep prod logs legible. */
function isRoutineSessionCheck(
  pathname: string,
  method: string,
  status: number
): boolean {
  return pathname === SESSION_PATH && method === "GET" && status < 400;
}

// Allowed origins are derived from env — no hardcoded prod URLs.
// Local-only origins are explicitly dev-only and never accepted in production.
const DEV_ONLY_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3001",
] as const;

function getProdOrigins(): string[] {
  return [
    process.env.APP_URL,
    process.env.AUTH_URL,
    process.env.NEXT_PUBLIC_URL,
    process.env.NEXT_PUBLIC_AUTH_URL,
  ].filter((v): v is string => Boolean(v));
}

function getAllowedOriginsSet(): Set<string> {
  return new Set<string>([
    ...getProdOrigins(),
    ...(process.env.NODE_ENV === "production" ? [] : DEV_ONLY_ORIGINS),
  ]);
}

export function getAllowedOrigin(request?: Request): string {
  const allowed = getAllowedOriginsSet();
  const origin = request?.headers.get("origin")?.replace(/\/+$/, "");
  if (origin && allowed.has(origin)) {
    return origin;
  }
  // Fallback for server-to-server calls without Origin (internal secret)
  if (!origin) {
    if (!allowed.size) {
      return process.env.APP_URL || process.env.AUTH_URL || "";
    }
    // In dev, prefer the local dev origin for internal calls
    if (
      process.env.NODE_ENV !== "production" &&
      allowed.has("http://localhost:3000")
    ) {
      return "http://localhost:3000";
    }
    return [...allowed][0] || "";
  }
  const prodFallback =
    process.env.APP_URL ||
    process.env.AUTH_URL ||
    process.env.NEXT_PUBLIC_URL ||
    process.env.NEXT_PUBLIC_AUTH_URL ||
    [...allowed][0] ||
    "";
  if (!prodFallback) {
    return "";
  }
  return process.env.NODE_ENV === "production"
    ? prodFallback
    : "http://localhost:3000";
}

export function corsHeaders(request?: Request): Record<string, string> {
  return {
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, Cache-Control, X-Requested-With",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Origin": getAllowedOrigin(request),
    Vary: "Origin",
  };
}

function addCorsHeaders(response: Response, request?: Request): Response {
  for (const [key, value] of Object.entries(corsHeaders(request))) {
    response.headers.set(key, value);
  }
  return response;
}

function addSecurityHeaders(response: Response): Response {
  for (const [key, value] of Object.entries(securityHeaders())) {
    response.headers.set(key, value);
  }
  return response;
}

function isTrpcPath(pathname: string): boolean {
  return TRPC_AUTH_PATHS.some((path) => pathname.endsWith(path));
}

// A no-op logger used when one is not injected, so the handler stays
// dependency-injected and trivially testable.
const noopLogger: HttpLogger = {
  debug: () => {
    /* empty */
  },
  error: () => {
    /* empty */
  },
  info: () => {
    /* empty */
  },
  warn: () => {
    /* empty */
  },
};

interface SessionBatchStats {
  count: number;
  maxDurationMs: number;
  minDurationMs: number;
  mobileCount: number;
  totalDurationMs: number;
  webCount: number;
}

export function createHttpHandler(deps: HttpHandlerDeps) {
  const {
    authInstance,
    appRouter,
    createContext,
    trpcFetchHandler,
    getClientIp = () => "unknown",
    security,
  } = deps;
  const log = deps.logger ?? noopLogger;

  let sessionBatch: SessionBatchStats = {
    count: 0,
    maxDurationMs: 0,
    minDurationMs: Number.POSITIVE_INFINITY,
    mobileCount: 0,
    totalDurationMs: 0,
    webCount: 0,
  };

  function flushSessionBatch() {
    if (sessionBatch.count === 0) {
      return;
    }
    const current = sessionBatch;
    sessionBatch = {
      count: 0,
      maxDurationMs: 0,
      minDurationMs: Number.POSITIVE_INFINITY,
      mobileCount: 0,
      totalDurationMs: 0,
      webCount: 0,
    };
    log.info(
      {
        avg_duration_ms: Math.round(current.totalDurationMs / current.count),
        client_counts: { mobile: current.mobileCount, web: current.webCount },
        count: current.count,
        max_duration_ms: current.maxDurationMs,
        min_duration_ms:
          current.minDurationMs === Number.POSITIVE_INFINITY
            ? 0
            : current.minDurationMs,
        path: SESSION_PATH,
        status: 200,
      },
      "session requests completed"
    );
  }

  const flushTimer = setInterval(flushSessionBatch, 60_000);
  flushTimer.unref();

  async function handleTrpc(
    request: Request,
    endpoint: string
  ): Promise<Response> {
    const response = await trpcFetchHandler({
      createContext,
      endpoint,
      onError({ error, path, input }) {
        log.error(
          { input, message: error.message, path },
          "tRPC request failed"
        );
      },
      req: request,
      router: appRouter,
    });
    return addCorsHeaders(response, request);
  }

  async function handleGetSession(request: Request): Promise<Response> {
    const session = await authInstance.api.getSession({
      headers: request.headers,
    });
    return Response.json(session, {
      headers: {
        "cache-control": "no-store",
        "content-type": "application/json",
        ...corsHeaders(request),
      },
      status: 200,
    });
  }

  async function route(request: Request, pathname: string): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(request), status: 204 });
    }
    if (pathname === HEALTH_PROBE_PATH) {
      return Response.json(
        {
          service: "auth",
          status: "ok",
          timestamp: new Date().toISOString(),
        },
        { status: 200 }
      );
    }
    if (pathname === SESSION_PATH) {
      return handleGetSession(request);
    }
    if (pathname.startsWith("/api/trpc")) {
      return handleTrpc(request, "/api/trpc");
    }
    if (
      pathname === "/api/auth/error" ||
      (pathname === "/" && new URL(request.url).searchParams.has("error"))
    ) {
      const url = new URL(request.url);
      const appUrl =
        process.env.APP_URL ||
        process.env.NEXT_PUBLIC_URL ||
        "https://asocialmedia.cc";
      const target = new URL("/login", appUrl);
      for (const [k, v] of url.searchParams) {
        target.searchParams.set(k, v);
      }
      return Response.redirect(target.toString(), 302);
    }
    if (pathname.startsWith("/api/auth")) {
      if (isTrpcPath(pathname)) {
        return handleTrpc(request, "/api/auth");
      }
      let authRequest = request;
      const origin = request.headers.get("origin");
      const hasSecret = Boolean(request.headers.get("x-internal-secret"));

      // Server-to-server calls carrying the internal secret may lack an Origin
      // header. Better Auth requires an Origin for CSRF checks on mutating requests;
      // synthesize the trusted origin so internal calls succeed without triggering
      // a "Missing or null Origin" rejection.
      if (!origin && hasSecret) {
        const allowedOrigin = getAllowedOrigin();
        const nextHeaders = new Headers(request.headers);
        nextHeaders.set("origin", allowedOrigin);
        if (!nextHeaders.has("referer")) {
          nextHeaders.set("referer", `${allowedOrigin}/`);
        }
        authRequest = new Request(request, { headers: nextHeaders });
      }

      const response = addCorsHeaders(
        await authInstance.handler(authRequest),
        request
      );
      if (OAUTH_CALLBACK_PATTERN.test(pathname)) {
        // A callback that passes validation answers with a 3xx redirect
        // onward to the web app's callbackURL. Classify by Location: a
        // redirect to /api/auth/error is a rejection (state mismatch,
        // expired flow, provider error); any other 3xx means the provider
        // round-trip succeeded. Missing Location or a non-3xx status is
        // unexpected and logged separately.
        const provider = pathname.split("/").at(-1);
        const state = new URL(request.url).searchParams.get("state");
        const location = response.headers.get("location");
        const isRedirect =
          response.status >= 300 && response.status < 400 && Boolean(location);
        if (isRedirect && location?.includes("/api/auth/error")) {
          const appUrl =
            process.env.APP_URL ||
            process.env.NEXT_PUBLIC_URL ||
            "https://asocialmedia.cc";
          const errUrl = new URL(location, request.url);
          const target = new URL("/login", appUrl);
          for (const [k, v] of errUrl.searchParams) {
            target.searchParams.set(k, v);
          }
          response.headers.set("location", target.toString());
          log.error(
            {
              has_state: Boolean(state),
              location: target.toString(),
              provider,
              status: response.status,
            },
            "oauth callback rejected"
          );
        } else if (isRedirect) {
          log.info(
            { location, provider, status: response.status },
            "oauth callback accepted"
          );
        } else {
          log.warn(
            {
              has_state: Boolean(state),
              provider,
              status: response.status,
            },
            "oauth callback ended without redirect"
          );
        }
      }
      return response;
    }
    return new Response("Not Found", { status: 404 });
  }

  async function handleRequest(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const startedAt = Date.now();

    let response: Response;
    let decision: SecurityDecision | undefined;
    try {
      if (security) {
        const ip = getClientIp(request);
        decision = await security.check(request, ip);
        if (!decision.allowed) {
          return addSecurityHeaders(
            addCorsHeaders(
              decision.response ?? new Response("Forbidden", { status: 403 }),
              request
            )
          );
        }
      }

      response = await route(request, pathname);
      await decision?.recordResponse?.(response.status);
    } catch (error) {
      flushSessionBatch();
      const message = error instanceof Error ? error.message : String(error);
      log.error({ message, pathname }, "request handler threw");
      response = Response.json(
        { error: "Internal server error" },
        {
          headers: {
            "content-type": "application/json",
            ...corsHeaders(request),
          },
          status: 500,
        }
      );
    }

    // The container healthcheck in the Dockerfile curls /api/health every 30s, so
    // a passing probe is not an event: at info it wrote thousands of identical
    // lines a day and buried the requests worth reading.
    if (isRoutineHealthProbe(pathname, response.status)) {
      return addSecurityHeaders(response);
    }

    const client =
      request.headers.get(CLIENT_PLATFORM_HEADER) === CLIENT_PLATFORM_MOBILE
        ? "mobile"
        : "web";
    const duration = Date.now() - startedAt;

    // Routine session checks succeed constantly (20-30x/sec); bundle them at debug
    // and emit periodic/batch summaries at info so production logs stay readable.
    // If a session check fails (status >= 400), it logs immediately as a failure.
    if (isRoutineSessionCheck(pathname, request.method, response.status)) {
      log.debug(
        {
          client,
          duration_ms: duration,
          method: request.method,
          path: pathname,
          request_id: request.headers.get("x-request-id") ?? undefined,
          status: response.status,
        },
        "request completed"
      );
      sessionBatch.count += 1;
      sessionBatch.totalDurationMs += duration;
      sessionBatch.minDurationMs = Math.min(
        sessionBatch.minDurationMs,
        duration
      );
      sessionBatch.maxDurationMs = Math.max(
        sessionBatch.maxDurationMs,
        duration
      );
      if (client === "mobile") {
        sessionBatch.mobileCount += 1;
      } else {
        sessionBatch.webCount += 1;
      }
      if (sessionBatch.count >= 100) {
        flushSessionBatch();
      }
      return addSecurityHeaders(response);
    }

    // Failures and all other requests log immediately.
    if (response.status >= 400) {
      flushSessionBatch();
      const level = response.status >= 500 ? "error" : "warn";
      log[level](
        {
          client,
          duration_ms: duration,
          method: request.method,
          path: pathname,
          request_id: request.headers.get("x-request-id") ?? undefined,
          status: response.status,
        },
        "request completed"
      );
    } else {
      log.info(
        {
          client,
          duration_ms: duration,
          method: request.method,
          path: pathname,
          request_id: request.headers.get("x-request-id") ?? undefined,
          status: response.status,
        },
        "request completed"
      );
    }

    return addSecurityHeaders(response);
  }

  handleRequest.flushSessionBatch = flushSessionBatch;
  return handleRequest;
}
