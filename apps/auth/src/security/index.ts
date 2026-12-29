import { createHmac, createHash, timingSafeEqual } from "node:crypto";

const TRAILING_SLASH_REGEX = /\/+$/;

export interface SecurityConfig {
  // Dev-only escape hatch: accept origins on loopback and private networks
  // (see isPrivateNetworkOrigin). The native app reaches the dev server on a
  // host alias that is not the literal "localhost" - Android emulators use
  // 10.0.2.2 and physical devices use a LAN address - and that address changes
  // with the network. Must stay false in production.
  allowPrivateNetworkOrigins: boolean;
  allowedOrigins: string[];
  anonRateLimitMax: number;
  anonRateLimitWindowMs: number;
  authRateLimitMax: number;
  authRateLimitWindowMs: number;
  burstRateLimitMax: number;
  burstRateLimitWindowMs: number;
  internalSecret: string | undefined;
  maxBodyBytes: number;
  maxConcurrentRequests: number;
  requestTimeoutMs: number;
  strictPaths: RegExp[];
  strictRateLimitMax: number;
  strictRateLimitWindowMs: number;
}

export interface SecurityDecision {
  allowed: boolean;
  recordResponse?: (status: number) => Promise<void>;
  reason?: string;
  response?: Response;
}

export interface Security {
  check: (request: Request, ip: string) => Promise<SecurityDecision>;
  headers: () => Record<string, string>;
}

export interface RateLimitHit {
  hit: boolean;
  retryAfterSeconds: number;
}

// Pluggable counter backend for the layered per-IP limits. The in-memory
// implementation is the default (fast, zero-dependency); a Redis-backed
// implementation survives restarts and deploys so an attacker cannot reset
// their budget by forcing a rollout. Implementations may be synchronous
// (in-memory) or asynchronous (Redis); callers always await the result.
export interface AsyncRateLimitStore {
  inspect?: (
    key: string,
    windowMs: number,
    max: number,
    now: number
  ) => RateLimitHit | Promise<RateLimitHit>;
  hit: (
    key: string,
    windowMs: number,
    max: number,
    now: number
  ) => RateLimitHit | Promise<RateLimitHit>;
}

export class InMemoryRateLimitStore implements AsyncRateLimitStore {
  private readonly entries = new Map<
    string,
    { count: number; resetAt: number }
  >();
  private lastPrune = Date.now();

  // Remote counts include this instance. A late reply must never lower the
  // observed count or overwrite a newer window.
  observe(key: string, count: number, resetAt: number, now: number) {
    if (!Number.isSafeInteger(count) || count < 1 || resetAt <= now) {
      return;
    }
    if (now - this.lastPrune > 60_000) {
      pruneStore(this.entries, now);
      this.lastPrune = now;
    }
    const current = this.entries.get(key);
    if (
      !current ||
      current.resetAt < resetAt ||
      (current.resetAt === resetAt && current.count < count)
    ) {
      this.entries.set(key, { count, resetAt });
    }
  }

  inspect(
    key: string,
    _windowMs: number,
    max: number,
    now: number
  ): RateLimitHit {
    const entry = this.entries.get(key);
    if (!entry || entry.resetAt <= now || entry.count < max) {
      return { hit: false, retryAfterSeconds: 0 };
    }
    return {
      hit: true,
      retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000),
    };
  }

  hit(key: string, windowMs: number, max: number, now: number): RateLimitHit {
    if (now - this.lastPrune > 60_000) {
      pruneStore(this.entries, now);
      this.lastPrune = now;
    }
    return rateLimitHit(this.entries, key, windowMs, max, now);
  }
}

function safeEqual(a: string | undefined, b: string | undefined): boolean {
  if (!(a && b)) {
    return false;
  }
  const aHash = createHash("sha256").update(a).digest();
  const bHash = createHash("sha256").update(b).digest();
  return timingSafeEqual(aHash, bHash);
}

function getClientOrigin(request: Request): string | undefined {
  return request.headers.get("origin") ?? undefined;
}

function hasValidSecret(request: Request, secret: string | undefined): boolean {
  if (!secret) {
    return false;
  }
  const header = request.headers.get("x-internal-secret") ?? undefined;
  return safeEqual(header, secret);
}

function hasSessionCookie(request: Request): boolean {
  const cookie = request.headers.get("cookie") ?? "";
  return cookie.includes("session_token=");
}

function isAllowedOrigin(
  origin: string | undefined,
  allowed: string[]
): boolean {
  if (!origin) {
    return false;
  }
  const normalized = origin.replace(TRAILING_SLASH_REGEX, "");
  return allowed.some(
    (entry) => entry.replace(TRAILING_SLASH_REGEX, "") === normalized
  );
}

// Hostnames that always mean "this machine" regardless of how it is addressed.
const LOOPBACK_HOSTNAMES = new Set(["localhost", "0.0.0.0", "::1", "[::1]"]);

// RFC 1918 private ranges, plus 127/8. Written out rather than regexed so the
// ranges are auditable at a glance.
function isPrivateIpv4(host: string): boolean {
  const segments = host.split(".");
  if (segments.length !== 4) {
    return false;
  }
  const octets = segments.map(Number);
  if (
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return false;
  }
  const [first, second] = octets as [number, number, number, number];
  if (first === 10 || first === 127) {
    return true;
  }
  if (first === 192 && second === 168) {
    return true;
  }
  return first === 172 && second >= 16 && second <= 31;
}

/**
 * True for loopback and private-network origins. Used only when
 * `allowPrivateNetworkOrigins` is set (development), so the native app can
 * reach the dev server on the emulator alias (10.0.2.2) or a LAN address
 * without every change of network needing an allowlist edit. Public hosts are
 * still rejected, so this cannot be used to accept a real cross-site origin.
 */
export function isPrivateNetworkOrigin(origin: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }
  return LOOPBACK_HOSTNAMES.has(hostname) || isPrivateIpv4(hostname);
}

// OAuth providers redirect the browser straight back to these endpoints
// (Google -> /api/auth/callback/google). Top-level navigation redirects carry
// no Origin header, so they would otherwise be rejected as server-to-server
// calls without the internal secret. These are legitimate browser callbacks:
// the provider's own state/CSRF handling protects them.
const OAUTH_CALLBACK_PREFIX = "/api/auth/callback/";

// After a failed callback or verification, Better Auth redirects the browser
// to its error page (/api/auth/error?error=...). That is the same class of
// top-level navigation: no Origin header, GET, and it only renders an error
// message, so it must not demand the internal secret.
const AUTH_ERROR_PATH = "/api/auth/error";

function isBrowserRedirectPath(pathname: string): boolean {
  return (
    pathname.startsWith(OAUTH_CALLBACK_PREFIX) || pathname === AUTH_ERROR_PATH
  );
}

// The signup/OTP tRPC surface (start, verify, resend, send-link) is
// abuse-prone: it creates pending accounts, emails OTPs to arbitrary
// addresses and verifies codes. Only the main app's server-side proxy (which
// presents the internal secret) may call it. Accepting a browser Origin here
// would bypass the main app's strict per-IP signup limit, so these paths
// require the secret unconditionally. The legacy /api/auth/pending-* aliases
// map to the same procedures and are covered too.
const SIGNUP_TRPC_PREFIXES = [
  "/api/trpc/pendingSignup",
  // Dead-code email-sending procedures (sendPasswordReset/sendVerification)
  // take an arbitrary recipient + attacker-chosen token from an anonymous
  // caller; only internal server-to-server callers may ever reach them.
  "/api/trpc/email.",
  "/api/auth/pending-signup",
  "/api/auth/pending-verify",
  "/api/auth/pending-resend",
  // Better Auth's direct email sign-up creates real account rows; the web app
  // never calls it (signup goes through pendingSignupStart), so browsers
  // must not be able to reach it with an Origin alone.
  "/api/auth/sign-up/email",
  // Email changes must pass the application route's current-inbox proof and collision review.
  "/api/auth/email-otp/request-email-change",
  "/api/auth/email-otp/change-email",
];

function isSignupProcedure(pathname: string): boolean {
  return SIGNUP_TRPC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

// Better-auth's email-OTP endpoints are brute-forceable when limits key on
// source IP alone: each re-minted code gives a fresh 6-digit space, and IP
// rotation resets per-IP buckets. A per-email budget survives IP rotation.
const OTP_PATHS = [
  "/api/auth/email-otp/",
  "/api/auth/sign-in/email-otp",
  "/api/auth/account-resolution/code",
];

function isOtpPath(pathname: string): boolean {
  return OTP_PATHS.some((prefix) => pathname.startsWith(prefix));
}

const OTP_PER_EMAIL_WINDOW_MS = 10 * 60 * 1000;
const OTP_PER_EMAIL_MAX = 5;

async function requestTarget(
  request: Request,
  field: "email" | "username"
): Promise<string | undefined> {
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return undefined;
    }
    const body = (await request.clone().json()) as {
      email?: unknown;
      username?: unknown;
    };
    const value = body?.[field];
    return typeof value === "string" ? value.trim().toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

function isStrictPath(pathname: string, strictPaths: RegExp[]): boolean {
  return strictPaths.some((pattern) => pattern.test(pathname));
}

function buildReject(
  status: number,
  body: Record<string, unknown>,
  retryAfterSeconds?: number
): SecurityDecision {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (retryAfterSeconds !== undefined) {
    headers["retry-after"] = String(retryAfterSeconds);
  }
  return {
    allowed: false,
    response: Response.json(body, { headers, status }),
  };
}

function pruneStore(
  store: Map<string, { count: number; resetAt: number }>,
  now: number
): void {
  for (const [key, value] of store.entries()) {
    if (value.resetAt <= now) {
      store.delete(key);
    }
  }
}

function rateLimitHit(
  store: Map<string, { count: number; resetAt: number }>,
  key: string,
  windowMs: number,
  max: number,
  now: number
): { hit: boolean; retryAfterSeconds: number } {
  const entry = store.get(key);
  if (!entry || entry.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { hit: false, retryAfterSeconds: 0 };
  }

  if (entry.count >= max) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((entry.resetAt - now) / 1000)
    );
    return { hit: true, retryAfterSeconds };
  }

  entry.count += 1;
  store.set(key, entry);
  return { hit: false, retryAfterSeconds: 0 };
}

const SECURITY_HEADERS: Record<string, string> = {
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "x-robots-tag": "noindex, nofollow",
};

export function securityHeaders(): Record<string, string> {
  return { ...SECURITY_HEADERS };
}

const headers = (): Record<string, string> => ({ ...SECURITY_HEADERS });

const rejectRateLimited = (retryAfterSeconds: number): SecurityDecision =>
  buildReject(
    429,
    { error: "rate-limited", retryAfter: retryAfterSeconds },
    retryAfterSeconds
  );

// Builds the security guard that runs before any request is routed. It
// rejects requests from disallowed origins, requests without the internal
// secret when they carry no browser origin, oversized bodies, and floods from
// a single IP. All responses get hardened security headers.
//
// The rate-limit store is pluggable: the default in-memory store resets on
// every deploy, so production injects the Redis-backed store to keep attacker
// budgets across restarts.
export function createSecurity(
  config: SecurityConfig,
  store: AsyncRateLimitStore = new InMemoryRateLimitStore()
): Security {
  const limiterSecret = config.internalSecret || crypto.randomUUID();
  const opaqueTarget = (...values: string[]) =>
    createHmac("sha256", limiterSecret)
      .update(JSON.stringify(values))
      .digest("hex");
  // Browser cross-origin calls carry an Origin header. Server-to-server calls
  // from the web app do not, so they must present the internal secret. OAuth
  // callbacks are browser redirects (GET, no Origin) and are allowed through
  // so Google/Reddit can hand the user back to the auth service.
  const checkOriginOrSecret = (
    request: Request,
    pathname: string
  ): SecurityDecision => {
    // Account-creation and OTP procedures are internal-only: the web app's
    // server proxy is the sole legitimate caller, so a browser Origin must
    // not substitute for the secret on these paths.
    if (isSignupProcedure(pathname)) {
      if (hasValidSecret(request, config.internalSecret)) {
        return { allowed: true };
      }
      return buildReject(403, { error: "internal-secret-required" });
    }
    const origin = getClientOrigin(request);
    if (origin) {
      if (
        !isAllowedOrigin(origin, config.allowedOrigins) &&
        !(config.allowPrivateNetworkOrigins && isPrivateNetworkOrigin(origin))
      ) {
        return buildReject(403, { error: "origin-not-allowed" });
      }
      return { allowed: true };
    }
    if (request.method === "GET" && isBrowserRedirectPath(pathname)) {
      return { allowed: true };
    }
    if (!hasValidSecret(request, config.internalSecret)) {
      return buildReject(403, { error: "internal-secret-required" });
    }
    return { allowed: true };
  };

  const check = async (
    request: Request,
    ip: string
  ): Promise<SecurityDecision> => {
    const now = Date.now();

    const { pathname } = new URL(request.url);

    if (request.method === "OPTIONS") {
      return checkOriginOrSecret(request, pathname);
    }

    if (request.method !== "GET" && request.method !== "POST") {
      return buildReject(405, { error: "method-not-allowed" });
    }

    if (pathname === "/api/health") {
      return { allowed: true };
    }

    // Non-health path checks: allowlist, body size, origin or internal
    // secret, then the layered per-IP flood limits.
    const allowedPath =
      pathname.startsWith("/api/auth") || pathname.startsWith("/api/trpc");
    if (!allowedPath) {
      return buildReject(404, { error: "not-found" });
    }

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > config.maxBodyBytes) {
      return buildReject(413, { error: "payload-too-large" });
    }

    const authDecision = checkOriginOrSecret(request, pathname);
    if (!authDecision.allowed) {
      return authDecision;
    }

    return await checkRateLimits(request, pathname, ip, now);
  };

  // Applies the layered per-IP limits: burst (continuous polling), strict
  // (brute-force targets), then a session-aware general limit.
  const checkRateLimits = async (
    request: Request,
    pathname: string,
    ip: string,
    now: number
  ): Promise<SecurityDecision> => {
    const burst = await store.hit(
      `burst:${ip}`,
      config.burstRateLimitWindowMs,
      config.burstRateLimitMax,
      now
    );
    if (burst.hit) {
      return rejectRateLimited(burst.retryAfterSeconds);
    }

    // Per-account OTP budget, keyed on the target email so rotating source
    // IPs cannot reset it. Counts sends and verify attempts together.
    if (isOtpPath(pathname)) {
      const email = await requestTarget(request, "email");
      if (email) {
        const otpBudget = await store.hit(
          `otp:${opaqueTarget("otp", email)}`,
          OTP_PER_EMAIL_WINDOW_MS,
          OTP_PER_EMAIL_MAX,
          now
        );
        if (otpBudget.hit) {
          return rejectRateLimited(otpBudget.retryAfterSeconds);
        }
      }
    }

    if (isStrictPath(pathname, config.strictPaths)) {
      const strict = await store.hit(
        `strict:${ip}:${pathname}`,
        config.strictRateLimitWindowMs,
        config.strictRateLimitMax,
        now
      );
      if (strict.hit) {
        return rejectRateLimited(strict.retryAfterSeconds);
      }
      // Narrow the budget only for repeated credential failures from the same
      // source and target. A shared proxy must not lock out unrelated users.
      const path = pathname.replace(TRAILING_SLASH_REGEX, "");
      if (
        request.method === "POST" &&
        store.inspect &&
        (path === "/api/auth/sign-in/email" ||
          path === "/api/auth/sign-in/username")
      ) {
        const field = path.endsWith("/email") ? "email" : "username";
        const target = await requestTarget(request, field);
        if (target) {
          const key = `credential-failure:${opaqueTarget(field, ip, target)}`;
          const windowMs = 60_000;
          const max = 6;
          const failures = await store.inspect(key, windowMs, max, now);
          if (failures.hit) {
            return rejectRateLimited(failures.retryAfterSeconds);
          }
          return {
            allowed: true,
            recordResponse: async (status) => {
              if (status === 401) {
                await store.hit(key, windowMs, max, Date.now());
              }
            },
          };
        }
      }
      return { allowed: true };
    }

    const authenticated = hasSessionCookie(request);
    const windowMs = authenticated
      ? config.authRateLimitWindowMs
      : config.anonRateLimitWindowMs;
    const max = authenticated
      ? config.authRateLimitMax
      : config.anonRateLimitMax;
    const limiterKey = authenticated ? `auth:${ip}` : `anon:${ip}`;

    const limit = await store.hit(limiterKey, windowMs, max, now);
    if (limit.hit) {
      return rejectRateLimited(limit.retryAfterSeconds);
    }

    return { allowed: true };
  };

  return { check, headers };
}
