import {
  and,
  enforceAccountSessionLimit,
  fromPrismaDateTime,
  isReservedUsername,
  isDeletionReservedUsername,
  prisma,
} from "@asm/db";
import { createLogger } from "@asm/logger";
import { expo } from "@better-auth/expo";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import {
  admin as adminPlugin,
  bearer,
  captcha,
  emailOTP,
  haveIBeenPwned,
  jwt,
  lastLoginMethod,
  twoFactor,
  username,
} from "better-auth/plugins";
import type {
  GoogleProfile,
  RedditProfile,
} from "better-auth/social-providers";

import { env } from "../../../env";
import { recoveryEmail } from "../../validation/account-identity";
import { validateEmailAdvanced } from "../../validation/email-validator";
import { accountCollisionProtection } from "../accounts/account-collision";
import {
  ACCOUNT_LINKING_POLICY,
  protectLastSignInMethod,
} from "../accounts/account-linking-policy";
import { accountResolutionCodes } from "../accounts/account-resolution-codes";
import { accountResolutionStore } from "../accounts/account-resolution-state";
import { socialUsername } from "../accounts/social-username";
import { buildPasskeyOrigins } from "../security/passkey-origins";
import {
  hashPassword,
  normalizePasswordHash,
  verifyPasswordHash,
} from "../security/password";
import { sessionMetadata } from "../session/session-metadata";
import { prismaAdapter } from "./prisma-adapter";

const DEFAULT_AVATARS = ["/avatars/default-1.png", "/avatars/default-2.png"];

export function pickRandomDefaultAvatar(): string {
  return DEFAULT_AVATARS[Math.floor(Math.random() * DEFAULT_AVATARS.length)];
}

export function extractTokenFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const lastSegment = parsed.pathname
      .split("/")
      .toReversed()
      .find((segment) => segment.length > 0);
    return parsed.searchParams.get("token") || lastSegment || "";
  } catch {
    const withoutQuery = url.split("?")[0] || "";
    return withoutQuery.split("/").pop() || "";
  }
}

function deriveUsernameFromProfile(
  profile:
    | {
        email?: string;
        username?: string;
        login?: string;
        screen_name?: string;
      }
    | unknown
): string {
  const obj =
    profile && typeof profile === "object"
      ? (profile as Record<string, unknown>)
      : {};
  const email = typeof obj.email === "string" ? obj.email : undefined;
  const candidate =
    (typeof obj.username === "string" && obj.username) ||
    (typeof obj.login === "string" && obj.login) ||
    (typeof (obj as { screen_name?: string }).screen_name === "string" &&
      (obj as { screen_name?: string }).screen_name) ||
    (email ? email.split("@")[0] : "");
  const sanitized = String(candidate)
    .toLowerCase()
    .replaceAll(/[^a-z0-9_]/g, "_")
    .replaceAll(/_+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
  return sanitized || (email ? email.split("@")[0] : "user");
}

export interface EmailService {
  sendPasswordResetEmail?: (
    email: string,
    token: string
  ) => Promise<{ success: boolean; error?: string; resetUrl?: string }>;
  sendVerificationEmail?: (
    email: string,
    token: string
  ) => Promise<{ success: boolean; error?: string; verificationUrl?: string }>;
}

export interface AuthConfig {
  baseURL?: string;
  emailService?: EmailService;
  environment?: "development" | "production";
  // Function to send verification OTP. Returns void to match better-auth's expectations.
  // The underlying email service returns EmailResult, but this function handles
  // the conversion and error propagation internally.
  sendVerificationOTP?: (params: {
    email: string;
    otp: string;
    type: string;
  }) => Promise<void>;
  sendTwoFactorOTP?: (params: { email: string; otp: string }) => Promise<void>;
  // Emails a "new sign-in" notice when a session is created for an account that
  // already had one. Injected by the auth service; advisory, so the
  // implementation must swallow its own failures.
  notifyNewClientLogin?: (params: {
    browser: string;
    city: string | null;
    country: string | null;
    ipAddress: string | null;
    recipient: string;
    signedInAt: string;
  }) => void;
  // Emails an "account connected/disconnected" notice. Injected by the auth
  // service so this package keeps no dependency on the mail stack; advisory
  // only, so implementations must swallow their own failures.
  notifySocialAccount?: (params: {
    accountName: string;
    action: "linked" | "unlinked";
    provider: "bluesky" | "google" | "reddit";
    recipient: string;
  }) => void;
  // Emails a "two-factor changed" notice. Injected by the auth service;
  // advisory, so the implementation must swallow its own failures.
  notifyTwoFactorChanged?: (params: {
    change: "disabled" | "enabled" | "method-changed";
    method: string;
    recipient: string;
  }) => void;
  turnstile?: {
    allowedHostnames: string[];
    secretKey: string;
  };
}

type SocialProviderName = "google" | "reddit";

export function resolveApplicationLoginMethod(path: string | undefined) {
  if (
    path === "/sign-in/username" ||
    path === "/two-factor/verify-backup-code" ||
    path === "/two-factor/verify-otp" ||
    path === "/two-factor/verify-totp"
  ) {
    return "email";
  }
  return null;
}

// Fields better-auth accepts from mapProfileToUser when creating/linking a
// user via a social provider. username is required; the rest shape the new
// account (Reddit exposes no email, so the derived name is what we can set).
// A type alias with an explicit index signature (not an interface) so it
// remains assignable to better-auth 1.7's OAuthMappedUser, which carries a
// string index signature for provider-specific extras like username.
interface SocialUserMapping {
  emailVerified?: boolean;
  name?: string;
  username: string;
  [key: string]: unknown;
}

// Ordered most-specific first. Every entry is a substring test, which is all the
// notice needs, and keeping them in a table means a new agent is one line.
const BROWSER_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/Edg\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/Firefox\//, "Firefox"],
  [/Chrome\//, "Chrome"],
  [/Safari\//, "Safari"],
];

// iOS is checked before macOS because an iPad user agent reports Macintosh.
const PLATFORM_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/Android/, "Android"],
  [/iPhone|iPad|iPod/, "iOS"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Windows/, "Windows"],
  [/Linux/, "Linux"],
];

function matchUserAgent(
  patterns: readonly (readonly [RegExp, string])[],
  userAgent: string,
  fallback: string
): string {
  return patterns.find(([pattern]) => pattern.test(userAgent))?.[1] ?? fallback;
}

// Turns a raw User-Agent into the short label the security emails print. Kept
// deliberately coarse: the notice only needs enough for the reader to recognise
// the device, not a fingerprint.
export function describeUserAgent(
  userAgent: string | null | undefined
): string {
  if (!userAgent) {
    return "Unknown browser";
  }

  return `${matchUserAgent(BROWSER_PATTERNS, userAgent, "A browser")} on ${matchUserAgent(
    PLATFORM_PATTERNS,
    userAgent,
    "an unknown device"
  )}`;
}

export interface SocialProvidersConfig {
  google?: {
    clientId: string;
    clientSecret: string;
    redirectURI?: string;
    mapProfileToUser: (profile: GoogleProfile) => SocialUserMapping;
  };
  reddit?: {
    clientId: string;
    clientSecret: string;
    redirectURI?: string;
    mapProfileToUser: (profile: RedditProfile) => SocialUserMapping;
  };
}

// The base URL better-auth builds its own callbacks and redirects from, resolved
// from the environment. Deliberately allowed to come back as nothing:
//
// `keys` runs with skipValidation in production, so its schema default for
// AUTH_URL does not apply there and an unset AUTH_URL resolves to undefined
// rather than to localhost. better-auth then derives the origin per request,
// which is what the auth service actually runs on in production and works
// behind the proxy in front of it. Setting AUTH_URL (or BETTER_AUTH_URL) is what
// makes it stop guessing - see apps/auth/.env.example.
//
// Exported for the reason a caller might reach for it: an absent value is
// meaningful here, and the alternative is `env.AUTH_URL` being typed as a
// non-empty string that production does not actually provide.
export function resolveAuthBaseUrl({
  authUrl,
  baseURL,
  betterAuthUrl,
}: {
  authUrl: string | undefined;
  baseURL: string | undefined;
  betterAuthUrl: string | undefined;
}): string | undefined {
  return baseURL || betterAuthUrl || authUrl || undefined;
}

function buildSocialProviderConfig(authBaseUrl: string | undefined): {
  socialProviders: SocialProvidersConfig;
  trustedProviders: SocialProviderName[];
} {
  const socialProviders: SocialProvidersConfig = {};
  const trustedProviders: SocialProviderName[] = [];

  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      mapProfileToUser(profile: GoogleProfile): SocialUserMapping {
        const derivedUsername = deriveUsernameFromProfile(profile);
        const email =
          typeof profile.email === "string" ? profile.email : undefined;
        return {
          emailVerified: Boolean(email) && profile.email_verified === true,
          name: derivedUsername,
          username: derivedUsername,
        };
      },
      // Omitted when the base URL is unknown, rather than assembled into
      // "undefined/api/auth/callback/google". better-auth derives the
      // redirect URI from its own request context, so the provider still
      // works; a wrong absolute URL is only ever noise.
      ...(authBaseUrl
        ? { redirectURI: `${authBaseUrl}/api/auth/callback/google` }
        : {}),
    };
    trustedProviders.push("google");
  }

  if (env.REDDIT_CLIENT_ID && env.REDDIT_CLIENT_SECRET) {
    socialProviders.reddit = {
      clientId: env.REDDIT_CLIENT_ID,
      clientSecret: env.REDDIT_CLIENT_SECRET,
      mapProfileToUser(profile: RedditProfile): SocialUserMapping {
        const derivedUsername = deriveUsernameFromProfile({
          username: profile.name,
        });
        return {
          // Reddit's OAuth does not expose the user's email; better-auth
          // synthesizes a placeholder. The OAuth handshake already proves
          // identity, so permit OAuth sign-in. recoveryEmail explicitly excludes
          // this placeholder from mail delivery and password setup.
          emailVerified: true,
          name: profile.name || derivedUsername,
          username: derivedUsername,
        };
      },
      // Omitted when the base URL is unknown, rather than assembled into
      // "undefined/api/auth/callback/reddit". better-auth derives the
      // redirect URI from its own request context, so the provider still
      // works; a wrong absolute URL is only ever noise.
      ...(authBaseUrl
        ? { redirectURI: `${authBaseUrl}/api/auth/callback/reddit` }
        : {}),
    };
    trustedProviders.push("reddit");
  }

  return { socialProviders, trustedProviders };
}

async function usernameExists(candidate: string): Promise<boolean> {
  const existing = await prisma.orm.public.Users.select("id")
    .where((candidateUser) => candidateUser.username.ilike(candidate))
    .first();
  return Boolean(existing) || (await isDeletionReservedUsername(candidate));
}

export function createAuthConfig(config: AuthConfig = {}) {
  const collisionProtection = accountCollisionProtection();
  const {
    baseURL,
    emailService,
    environment = env.NODE_ENV || "development",
    notifyNewClientLogin,
    notifySocialAccount,
    notifyTwoFactorChanged,
    sendVerificationOTP,
    sendTwoFactorOTP,
  } = config;

  // Advisory two-factor notice. Looks the user up for their verified address;
  // every failure is swallowed so a mail problem can never fail the 2FA change.
  async function queueTwoFactorNotice(
    userId: string,
    change: "disabled" | "enabled"
  ): Promise<void> {
    if (!notifyTwoFactorChanged) {
      return;
    }
    try {
      const user = await prisma.orm.public.Users.select(
        "email",
        "emailVerified"
      )
        .where({ id: userId })
        .first();
      if (!user?.email || !user.emailVerified) {
        return;
      }
      const remaining = await prisma.orm.public.TwoFactor.select("id")
        .where({ userId })
        .first();
      notifyTwoFactorChanged({
        change,
        method: remaining
          ? "Authenticator app and email codes"
          : "Email codes only",
        recipient: user.email,
      });
    } catch (error) {
      console.error(
        "Failed to queue two-factor notice:",
        error instanceof Error ? error.message : error
      );
    }
  }

  const authBaseUrl = resolveAuthBaseUrl({
    authUrl: env.AUTH_URL,
    baseURL,
    betterAuthUrl: process.env.BETTER_AUTH_URL,
  }); // The web app imports auth helpers while collecting route data at build time.
  // Env validation is intentionally skipped there, so retain a valid relying
  // party origin even though the production runtime still supplies APP_URL.
  const defaultPasskeyAppUrl =
    environment === "production"
      ? "https://asocialmedia.cc"
      : "http://localhost:3000";
  const passkeyOrigin = new URL(env.APP_URL || defaultPasskeyAppUrl).origin;
  const passkeyRpId = new URL(passkeyOrigin).hostname;
  // Native Android passkeys present the APK signing-cert hash as their
  // origin, so the release cert(s) must be listed alongside the web origin.
  const passkeyOrigins = buildPasskeyOrigins(
    passkeyOrigin,
    env.PASSKEY_ANDROID_APK_KEY_HASHES
  );
  const { socialProviders, trustedProviders } =
    buildSocialProviderConfig(authBaseUrl);

  const database = prismaAdapter(prisma);

  // Structured logger for better-auth's own diagnostics (OAuth state
  // failures, provider errors) so they land in the same pino stream with
  // trace context instead of raw console output.
  const authLogger = createLogger({ serviceName: "auth-better-auth" });

  // eslint-disable-next-line sort-keys
  return betterAuth({
    baseURL: authBaseUrl,
    database,

    // Pipe better-auth's internal logs (OAuth state failures, provider
    // errors) into the service's structured pino output so they carry the
    // same trace context and stream as every other auth log line.
    logger: {
      log(level, message, ...args) {
        const entry = { details: args, source: "better-auth" };
        if (level === "error") {
          authLogger.error(entry, message);
        } else if (level === "warn") {
          authLogger.warn(entry, message);
        } else {
          authLogger.info(entry, message);
        }
      },
    },

    user: {
      additionalFields: {
        avatarKey: {
          input: false,
          required: false,
          type: "string",
        },
        avatarUrl: {
          input: false,
          required: false,
          type: "string",
        },
        displayUsername: {
          required: false,
          type: "string",
        },
        role: {
          defaultValue: "user",
          // Server-managed privilege claim. Without input:false better-auth's
          // sign-up schema copies any extra body key verbatim into the created
          // user row, letting an anonymous visitor register with role=admin.
          input: false,
          required: true,
          type: "string",
        },
        username: {
          required: true,
          type: "string",
        },
      },
      fields: {
        name: "displayName",
      },
      validateUserInfo: collisionProtection.validate,
    },

    plugins: [
      // Resolve new OAuth handles before the username plugin rejects collisions.
      socialUsername({
        isReserved: (candidate) =>
          isReservedUsername(candidate) ||
          isDeletionReservedUsername(candidate),
      }),
      username(),
      protectLastSignInMethod(),
      collisionProtection.plugin,
      accountResolutionCodes(sendVerificationOTP),
      // Native mobile app (Expo, scheme asocialmedia://). The after-hook only
      // rewrites OAuth magic-link/verify deep-link redirects, so email login
      // flows are unaffected; the scheme must stay in trustedOrigins below.
      expo(),
      // Accepts Authorization: Bearer <session_token> headers from native apps
      // and converts them to authenticated sessions on all Better Auth endpoints.
      bearer(),
      jwt(),
      adminPlugin(),
      twoFactor({
        accountLockout: {
          durationSeconds: 15 * 60,
          maxFailedAttempts: 10,
        },
        backupCodeOptions: {
          storeBackupCodes: "encrypted",
        },
        issuer: "asocialmedia",
        otpOptions: sendTwoFactorOTP
          ? {
              allowedAttempts: 3,
              period: 5,
              sendOTP: async ({ otp, user }) => {
                if (!user.email || !user.emailVerified) {
                  throw new APIError("BAD_REQUEST", {
                    message:
                      "A verified email address is required for email two-factor authentication.",
                  });
                }
                await sendTwoFactorOTP({ email: user.email, otp });
              },
              storeOTP: "encrypted",
            }
          : undefined,
      }),
      passkey({
        origin: passkeyOrigins,
        rpID: passkeyRpId,
        rpName: "asocialmedia",
      }),
      lastLoginMethod({
        customResolveMethod: (context) =>
          resolveApplicationLoginMethod(context.path),
        storeInDatabase: true,
      }),
      // Covers Better Auth's built-in credential routes. The application uses
      // a separate pending-signup endpoint too, which verifies Turnstile at
      // its own server boundary before it can call the auth service.
      ...(config.turnstile
        ? [
            captcha({
              allowedHostnames: config.turnstile.allowedHostnames,
              endpoints: ["/sign-up/email"],
              expectedAction: "signup",
              provider: "cloudflare-turnstile",
              secretKey: config.turnstile.secretKey,
            }),
          ]
        : []),
      haveIBeenPwned({
        customPasswordCompromisedMessage:
          "This password has appeared in a data breach. Please choose a different password.",
      }),
      ...(sendVerificationOTP
        ? [
            emailOTP({
              allowedAttempts: 3,
              changeEmail: {
                enabled: true,
                // The web route verifies the *current* email itself (sending an
                // OTP to the user's existing address and confirming it) before
                // starting the change. Keeping this false lets accounts without
                // an email (Reddit signups) use the same flow to add a recovery
                // address, while accounts that have an email are still forced
                // through current-email verification by the route.
                verifyCurrentEmail: false,
              },
              // Account creation never happens through OTP sign-in: the app's
              // own signup flow handles registration. Leaving sign-up enabled
              // would let anyone mint an account on an arbitrary address by
              // guessing a code.
              disableSignUp: true,
              expiresIn: 300,
              otpLength: 6,
              overrideDefaultEmailVerification: true,
              sendVerificationOTP,
            }),
          ]
        : []),
    ],

    emailAndPassword: {
      enabled: true,
      password: {
        hash: (password: string) => hashPassword(password),
        verify: ({ hash, password }: { hash: string; password: string }) =>
          verifyPasswordHash(password, hash),
      },
      requireEmailVerification: true,
      // Invalidate every existing session when the password changes, so a
      // stolen session token does not survive a password reset.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: emailService?.sendPasswordResetEmail
        ? async ({ user, url }) => {
            const email = recoveryEmail(user.email);
            if (!email) {
              return;
            }
            const token = extractTokenFromUrl(url);
            await emailService.sendPasswordResetEmail?.(email, token);
          }
        : () => {
            if (environment === "development") {
              console.warn("Password reset email service not configured");
            } else {
              throw new Error("Password reset email service not configured");
            }
            return Promise.resolve();
          },
    },

    ...(trustedProviders.length > 0 ? { socialProviders } : {}),

    account: {
      accountLinking: {
        ...ACCOUNT_LINKING_POLICY,
        enabled: trustedProviders.length > 0,
        trustedProviders,
      },
      // OAuth state is dual-tracked: a database verification row (shared
      // Postgres, always present) plus a signed browser cookie (CSRF second
      // layer). In production the web app and auth service run on different
      // subdomains. The database verification row proves the callback
      // belongs to a flow this server started, guaranteeing security without
      // cookie loss causing state_mismatch.
      skipStateCookieCheck: true,
    },

    session: {
      additionalFields: {
        country: {
          input: false,
          required: false,
          type: "string",
        },
      },
      cookieCache: {
        enabled: false,
      },
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      // freshAge can protect sensitive actions; keep default or tune as needed
    },

    // eslint-disable-next-line sort-keys
    advanced: {
      useSecureCookies: environment === "production",
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for", "x-real-ip"],
      },
      ...(environment === "production"
        ? {
            crossSubDomainCookies: {
              domain: ".asocialmedia.cc",
              enabled: true,
            },
          }
        : {}),
      database: {
        generateId: () => crypto.randomUUID(),
      },
      // cookiePrefix can be set if multiple auth stacks coexist
    },

    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        const userId = ctx.context.newSession?.user.id;
        const password = ctx.body?.password;
        if (
          process.env.AUTH_ARGON2ID_WRITES !== "true" ||
          !userId ||
          typeof password !== "string" ||
          !["/sign-in/email", "/sign-in/username"].includes(ctx.path)
        ) {
          return;
        }
        try {
          const credential = await prisma.orm.public.Accounts.select(
            "id",
            "password"
          )
            .where({ userId, accountId: userId, providerId: "credential" })
            .first();
          const previous = credential?.password;
          if (
            !credential ||
            !previous ||
            !normalizePasswordHash(previous)?.startsWith("scrypt$") ||
            !(await verifyPasswordHash(password, previous))
          ) {
            return;
          }
          const replacement = await hashPassword(password);
          // A concurrent password reset must win, including in the legacy mirror.
          await prisma.transaction(async (tx) => {
            const changed = await tx.orm.public.Accounts.where({
              id: credential.id,
              userId,
              password: previous,
            }).updateAndCount({ password: replacement });
            if (changed === 1) {
              await tx.orm.public.Users.where((row) =>
                and(
                  row.id.eq(userId),
                  row.accountDeletionAcceptedAt.isNull(),
                  row.passwordHash.eq(previous)
                )
              ).updateAndCount({ passwordHash: replacement });
            }
          });
        } catch {
          console.warn("Password hash upgrade deferred");
        }
      }),
      before: createAuthMiddleware(async (ctx) => {
        // Reject throwaway/suspicious email addresses BEFORE the user row is
        // created. Without this gate the address was only scored when the
        // verification OTP was sent - a background task that runs after
        // sign-up already returned 200 - so junk accounts piled up in the
        // database with no way to ever verify them. Social sign-ups are not
        // affected: this path only fires for email+password registration.
        if (!ctx.path.startsWith("/sign-up/email")) {
          return;
        }
        const body = ctx.body as { email?: unknown } | undefined;
        const email = typeof body?.email === "string" ? body.email : "";
        if (!email) {
          return;
        }
        const validation = await validateEmailAdvanced(email, {
          skipMxCheck: true,
          skipSmtpCheck: true,
          timeout: 5000,
        });
        if (!validation.isValid) {
          throw new APIError("BAD_REQUEST", {
            message:
              "This email address cannot be used to register. Please use a different address.",
          });
        }
      }),
    },

    verification: {
      modelName: "verification",
    },

    trustedOrigins: [
      env.APP_URL,
      env.AUTH_URL,
      "https://asocialmedia.cc",
      "https://auth.asocialmedia.cc",
      // Native mobile app scheme (Expo app.json scheme). Required for
      // deep-link auth callbacks; email login via the web proxy is unaffected.
      "asocialmedia://",
      // Local development origins never ship to production. Web, auth and
      // media all run as plain localhost servers in dev (3000/3001/3010).
      ...(environment === "production"
        ? []
        : [
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:3001",
            // Expo Go / dev-client origins. Dev only, never production.
            "exp://",
            "exp://**",
            "exp://192.168.*.*:*/**",
          ]),
    ].filter(Boolean),

    telemetry: {
      enabled: false,
    },

    databaseHooks: {
      account: {
        create: {
          after: async (account) => {
            // better-auth stores the OAuth linkage in the Account table, but
            // the app reads googleId/redditId directly off the user. Mirror the
            // provider linkage onto the user so the linked-accounts UI and any
            // downstream lookups reflect the connection immediately.
            try {
              if (account.providerId === "google") {
                await prisma.orm.public.Users.where((row) =>
                  and(
                    row.id.eq(account.userId),
                    row.accountDeletionAcceptedAt.isNull()
                  )
                ).updateAndCount({ googleId: account.accountId });
              } else if (account.providerId === "reddit") {
                await prisma.orm.public.Users.where((row) =>
                  and(
                    row.id.eq(account.userId),
                    row.accountDeletionAcceptedAt.isNull()
                  )
                ).updateAndCount({ redditId: account.accountId });
              } else if (
                account.providerId === "credential" &&
                account.password
              ) {
                await prisma.orm.public.Users.where((row) =>
                  and(
                    row.id.eq(account.userId),
                    row.accountDeletionAcceptedAt.isNull()
                  )
                ).updateAndCount({ passwordHash: account.password });
              }
            } catch (error) {
              console.error(
                "Failed to mirror social provider id onto user:",
                error instanceof Error ? error.message : error
              );
            }

            // Advisory notice that a provider was connected. The notifier is
            // injected by the auth service and swallows its own failures, so a
            // mail problem can never break the link that just succeeded.
            if (
              notifySocialAccount &&
              (account.providerId === "google" ||
                account.providerId === "reddit")
            ) {
              try {
                const linkedUser = await prisma.orm.public.Users.select(
                  "email",
                  "emailVerified"
                )
                  .where({ id: account.userId })
                  .first();
                if (linkedUser?.email && linkedUser.emailVerified) {
                  notifySocialAccount({
                    accountName: account.accountId,
                    action: "linked",
                    provider: account.providerId,
                    recipient: linkedUser.email,
                  });
                }
              } catch (error) {
                console.error(
                  "Failed to queue social link notice:",
                  error instanceof Error ? error.message : error
                );
              }
            }
          },
        },
        delete: {
          after: async (account) => {
            if (
              account.providerId !== "google" &&
              account.providerId !== "reddit"
            ) {
              return;
            }
            const remaining = await prisma.orm.public.Accounts.select(
              "accountId"
            )
              .where({ providerId: account.providerId, userId: account.userId })
              .first();
            await prisma.orm.public.Users.where({ id: account.userId })
              .where((row) => row.accountDeletionAcceptedAt.isNull())
              .updateAndCount(
                account.providerId === "google"
                  ? { googleId: remaining?.accountId ?? null }
                  : { redditId: remaining?.accountId ?? null }
              );
          },
        },
        update: {
          after: async (account) => {
            // better-auth's native reset/change-password paths write only the
            // credential account row. Users.passwordHash is a legacy mirror
            // that other code still reads, so keep it in sync or the two
            // stores diverge after every password change.
            try {
              if (
                account.providerId === "credential" &&
                typeof account.password === "string" &&
                account.password.length > 0
              ) {
                await prisma.orm.public.Users.where((row) =>
                  and(
                    row.id.eq(account.userId),
                    row.accountDeletionAcceptedAt.isNull()
                  )
                ).updateAndCount({ passwordHash: account.password });
              }
            } catch (error) {
              console.error(
                "Failed to mirror credential password onto user:",
                error instanceof Error ? error.message : error
              );
            }
          },
        },
      },

      session: {
        create: {
          after: async (session, context) => {
            const reviewId = context?.headers?.get("x-asm-account-resolution");
            const secret = process.env.BETTER_AUTH_SECRET;
            if (
              reviewId &&
              secret &&
              context?.headers?.get("x-internal-secret") === secret
            ) {
              const review = await accountResolutionStore.read(reviewId);
              if (
                review?.state.identityVerified &&
                [review.state.userId, review.state.otherUserId].includes(
                  session.userId
                )
              ) {
                return;
              }
            }
            await enforceAccountSessionLimit(session.userId);

            // A new sign-in to an account that already had sessions is the
            // "another device" case. First-ever sign-ins (right after signup)
            // have no earlier session to differ from, so skip them.
            if (notifyNewClientLogin) {
              try {
                const existingSessions =
                  await prisma.orm.public.Sessions.select("id")
                    .where({ userId: session.userId })
                    .first();
                const account = await prisma.orm.public.Users.select(
                  "email",
                  "emailVerified"
                )
                  .where({ id: session.userId })
                  .first();

                if (
                  account?.email &&
                  account.emailVerified &&
                  existingSessions
                ) {
                  const headers = context?.headers ?? context?.request?.headers;
                  const userAgentValue = headers?.get("user-agent");
                  const sessionCountry = (session as { country?: unknown })
                    .country;
                  notifyNewClientLogin({
                    browser: describeUserAgent(userAgentValue ?? null),
                    city: null,
                    country:
                      typeof sessionCountry === "string"
                        ? sessionCountry
                        : null,
                    ipAddress: session.ipAddress ?? null,
                    recipient: account.email,
                    signedInAt: new Date().toISOString(),
                  });
                }
              } catch (error) {
                console.error(
                  "Failed to queue new sign-in notice:",
                  error instanceof Error ? error.message : error
                );
              }
            }
          },
          before: async (session, context) => {
            const user = await prisma.orm.public.Users.select(
              "accountDeletionAcceptedAt",
              "banExpires",
              "banReason",
              "banned"
            )
              .where({ id: session.userId })
              .first();

            if (!user || user.accountDeletionAcceptedAt) {
              return false;
            }

            if (user.banned) {
              const now = new Date();
              const banExpires = user.banExpires
                ? fromPrismaDateTime(user.banExpires)
                : null;
              const isExpired = banExpires && banExpires <= now;

              if (isExpired) {
                await prisma.orm.public.Users.where({
                  id: session.userId,
                }).updateFirst({
                  banExpires: null,
                  banReason: null,
                  banned: false,
                });
              } else {
                throw new Error(
                  JSON.stringify({
                    banExpires: banExpires?.toISOString(),
                    banReason: user.banReason || "Account suspended",
                    code: "USER_BANNED",
                  })
                );
              }
            }

            return {
              data: {
                ...session,
                ...sessionMetadata(
                  session,
                  context?.headers ?? context?.request?.headers
                ),
              },
            };
          },
        },
      },

      // Two-factor state lives in its own table: a row appearing means TOTP was
      // enrolled, a row disappearing means it was removed. better-auth owns
      // both writes, so the hooks below are the only place that can observe
      // them without reimplementing the flow.
      twoFactor: {
        create: {
          after: async (factor: { userId: string }) => {
            await queueTwoFactorNotice(factor.userId, "enabled");
          },
        },
        delete: {
          after: async (factor: { userId: string }) => {
            await queueTwoFactorNotice(factor.userId, "disabled");
          },
        },
      },

      user: {
        create: {
          before: async (user) => {
            // Assign a random default avatar at creation time (not in `after`,
            // which would miss the session returned to the client on signup).
            // Stored as relative path (e.g. "/avatars/default-1.png") so it works
            // consistently across all environments.
            const avatarUrl = pickRandomDefaultAvatar();

            // Backstop for the privilege model: no sign-up path may ever mint
            // an admin. input:false already keeps client bodies from setting
            // role; this guarantees the default even if a future better-auth
            // version changes how additional fields are parsed. Admins are
            // promoted exclusively through the admin setRole procedure.
            let data: Record<string, unknown> = {
              ...user,
              avatarUrl,
              role: "user",
            };
            const requestedUsername =
              typeof data.username === "string" && data.username.trim()
                ? data.username.trim()
                : null;
            if (requestedUsername) {
              const base = requestedUsername;
              let candidate = base;
              let attempt = 2;
              const MAX_ATTEMPTS = 50;
              for (;;) {
                // Reserved handles (e.g. the "zeph" moderation persona) are
                // treated as taken so an OAuth user never lands on one.
                if (isReservedUsername(candidate)) {
                  candidate = `${base}${attempt}`;
                  attempt += 1;
                  if (attempt > MAX_ATTEMPTS) {
                    candidate = `${base}-${Date.now().toString(36)}`;
                    break;
                  }
                  continue;
                }
                // oxlint-disable-next-line no-await-in-loop -- uniqueness is probed one candidate at a time
                const existing = await usernameExists(candidate);
                if (!existing) {
                  break;
                }
                candidate = `${base}${attempt}`;
                attempt += 1;
                if (attempt > MAX_ATTEMPTS) {
                  candidate = `${base}-${Date.now().toString(36)}`;
                  break;
                }
              }
              data = { ...data, username: candidate };
            }

            return { data };
          },
        },
      },
    },

    ...(!sendVerificationOTP &&
      emailService?.sendVerificationEmail && {
        emailVerification: {
          autoSignInAfterVerification: true,
          sendOnSignUp: true,
          sendVerificationEmail: async ({ user, url }) => {
            const token = extractTokenFromUrl(url);
            await emailService.sendVerificationEmail?.(user.email, token);
          },
        },
      }),
  });
}

// A bare instance, for this package's own request helpers in ./middleware. The
// auth service does not use it: it builds its own with the email service and OTP
// senders, which is the one that matters in production.
//
// The web app reaches this module through the package barrel - to hash a
// password, for instance - and so constructs this instance on the first request
// that needs one. With no AUTH_URL in production it has no base URL and
// better-auth says so on every boot. Setting AUTH_URL in the deployment (see
// apps/auth/.env.example) is the fix; see resolveAuthBaseUrl.
export const auth = createAuthConfig();
