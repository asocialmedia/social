import { describe, expect, mock, test } from "bun:test";

mock.module("../../../env", () => ({
  env: {
    APP_URL: "http://localhost:3000",
    AUTH_URL: "http://localhost:3001",
    GOOGLE_CLIENT_ID: "mock-google-client-id",
    GOOGLE_CLIENT_SECRET: "mock-google-client-secret",
    NODE_ENV: "development",
    REDDIT_CLIENT_ID: "mock-reddit-client-id",
    REDDIT_CLIENT_SECRET: "mock-reddit-client-secret",
  },
}));

// The prisma adapter reaches the database at import time through @asm/db, so
// mock it before the module under test loads. Both providers use fixture credentials.
mock.module("@asm/db", () => ({
  accountDeletionClaimIsHeld: () => Promise.resolve(false),
  and: () => null,
  createAccountResolutionState: () => Promise.resolve(),
  enforceAccountSessionLimit: () => Promise.resolve([]),
  exactInsensitivePattern: (value: string) =>
    value.replaceAll(/[\\%_]/g, "\\$&"),
  fromPrismaDateTime: (value: Date) => value,
  isReservedUsername: () => false,
  isDeletionReservedUsername: () => false,
  lockActiveAccount: () => Promise.resolve(true),
  prisma: {
    orm: { public: {} },
    transaction: () => Promise.resolve(),
  },
  readAccountResolutionState: () => Promise.resolve(null),
  toPrismaDateTime: (value: Date) => value,
  updateAccountResolutionState: () => Promise.resolve(false),
}));
mock.module("@better-auth/passkey", () => ({
  passkey: () => ({}),
}));
// @better-auth/expo pulls HIDE_METADATA from "better-auth" at import time, and
// the better-auth mock below only provides `betterAuth` - so leaving this
// unmocked fails module resolution before any test runs.
mock.module("@better-auth/expo", () => ({
  expo: () => ({}),
}));
mock.module("better-auth/api", () => ({
  APIError: class APIError extends Error {
    override name = "APIError";
  },
  addOAuthServerContext: () => Promise.resolve(),
  createAuthEndpoint: () => ({}),
  createAuthMiddleware: (fn: unknown) => fn,
  getOAuthState: () => Promise.resolve(null),
  getSessionFromCtx: () => Promise.resolve(null),
}));

// Capture the config better-auth receives so environment-dependent branches
// can be asserted without spinning up a real auth instance.
const capturedConfigs: Record<string, unknown>[] = [];
mock.module("better-auth", () => ({
  betterAuth: (config: Record<string, unknown>) => {
    capturedConfigs.push(config);
    return { api: {}, handler: () => {} };
  },
}));
mock.module("better-auth/plugins", () => ({
  admin: () => ({}),
  // config.ts registers this plugin (it is what lets the native app
  // authenticate with `Authorization: Bearer <session_token>`). The mock
  // replaces the module wholesale, so a named import the real module exports
  // but the mock omits fails module resolution and takes the whole file down
  // before a single test runs. Keep this list in step with config.ts's imports.
  bearer: () => ({}),
  captcha: () => ({}),
  emailOTP: () => ({}),
  haveIBeenPwned: () => ({}),
  jwt: () => ({}),
  lastLoginMethod: () => ({}),
  twoFactor: () => ({}),
  username: () => ({}),
}));

// Capture level routing so better-auth diagnostics can be asserted without
// depending on pino's transport internals.
const logCalls: { entry: unknown; level: string; message: string }[] = [];
mock.module("@asm/logger", () => ({
  createLogger: () => ({
    debug: (entry: unknown, message: string) => {
      logCalls.push({ entry, level: "debug", message });
    },
    error: (entry: unknown, message: string) => {
      logCalls.push({ entry, level: "error", message });
    },
    info: (entry: unknown, message: string) => {
      logCalls.push({ entry, level: "info", message });
    },
    warn: (entry: unknown, message: string) => {
      logCalls.push({ entry, level: "warn", message });
    },
  }),
}));

const { createAuthConfig } = await import("../configuration/config");

function lastCaptured(): Record<string, unknown> {
  const config = capturedConfigs.at(-1);
  if (!config) {
    throw new Error("betterAuth was never called");
  }
  return config;
}

describe("createAuthConfig oauth state cookie policy", () => {
  test("maps Reddit's actual name field to a unique app username", () => {
    createAuthConfig({ baseURL: "http://localhost:3001" });
    const providers = lastCaptured().socialProviders as {
      reddit: {
        mapProfileToUser: (profile: { name: string }) => {
          emailVerified: boolean;
          name: string;
          username: string;
        };
        redirectURI: string;
      };
    };
    expect(
      providers.reddit.mapProfileToUser({ name: "Some-Redditor" })
    ).toEqual({
      emailVerified: true,
      name: "Some-Redditor",
      username: "some_redditor",
    });
    expect(providers.reddit.redirectURI).toBe(
      "http://localhost:3001/api/auth/callback/reddit"
    );
  });

  test("skips the state cookie check in development (split dev hosts)", () => {
    createAuthConfig({ environment: "development" });

    const account = lastCaptured().account as {
      skipStateCookieCheck?: boolean;
    };
    // Dev origins differ from the callback host, so the state cookie set
    // during sign-in is not always replayed on the callback; the database
    // verification row remains the CSRF guarantee in development.
    expect(account.skipStateCookieCheck).toBe(true);
  });

  test("skips the state cookie check in production (cross-subdomain resilience)", () => {
    createAuthConfig({ environment: "production" });

    const config = lastCaptured();
    const account = config.account as { skipStateCookieCheck?: boolean };
    const advanced = config.advanced as {
      crossSubDomainCookies?: { domain?: string; enabled?: boolean };
      useSecureCookies?: boolean;
    };

    expect(account.skipStateCookieCheck).toBe(true);
    expect(advanced.crossSubDomainCookies).toEqual({
      domain: ".asocialmedia.cc",
      enabled: true,
    });
    expect(advanced.useSecureCookies).toBe(true);
  });

  test("routes better-auth diagnostics through the structured logger", () => {
    logCalls.length = 0;
    createAuthConfig({ environment: "development" });

    const logger = lastCaptured().logger as {
      log: (level: string, message: string, ...args: unknown[]) => void;
    };
    expect(typeof logger?.log).toBe("function");

    logger.log("error", "Failed to parse state", { state: "abc" });
    logger.log("warn", "degraded provider", { provider: "google" });
    logger.log("info", "flow started");

    expect(logCalls).toEqual([
      {
        entry: { details: [{ state: "abc" }], source: "better-auth" },
        level: "error",
        message: "Failed to parse state",
      },
      {
        entry: { details: [{ provider: "google" }], source: "better-auth" },
        level: "warn",
        message: "degraded provider",
      },
      {
        entry: { details: [], source: "better-auth" },
        level: "info",
        message: "flow started",
      },
    ]);
  });

  test("derives the google callback from the resolved auth base url", () => {
    createAuthConfig({ baseURL: "http://localhost:3001" });

    const socialProviders = lastCaptured().socialProviders as
      | { google?: { redirectURI?: string } }
      | undefined;

    expect(socialProviders?.google?.redirectURI).toBe(
      "http://localhost:3001/api/auth/callback/google"
    );
  });
});
