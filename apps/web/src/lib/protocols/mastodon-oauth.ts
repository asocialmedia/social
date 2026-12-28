import "server-only";
import { createHash, randomBytes } from "node:crypto";

import {
  accountDeletionClaimIsHeld,
  lockActiveAccount,
  prisma,
  redis,
} from "@asm/db";
import { mastodonInstance, mastodonLocalId } from "@asm/protocols/discovery";
import { z } from "zod";

import { ProtocolGatewayError } from "./gateway";
import { mastodonRequest } from "./mastodon-http";
import { openMastodon, sealMastodon } from "./mastodon-secrets";
import { matchesNativeChallenge } from "./native-oauth";

const prefix = "asm:mastodon:oauth:v1:";
const scopes =
  "read:accounts read:search read:statuses read:follows write:favourites write:statuses write:follows";
const identifier = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[\u0021-\u007E]+$/u);
const appSchema = z.object({
  client_id: identifier,
  client_secret: identifier,
});
export const nativeProof = z.strictObject({
  challenge: z.string().regex(/^[a-f0-9]{64}$/u),
  state: z.uuid(),
});
export const ticketSchema = z.string().regex(/^[\w-]{43}$/u);
const token = () => randomBytes(32).toString("base64url");
const flowSchema = z.object({
  userId: z.string(),
  instance: mastodonInstance,
  app: appSchema,
  verifier: ticketSchema,
  native: nativeProof.optional(),
});
const sessionSchema = z.object({
  instance: mastodonInstance,
  token: identifier,
  app: appSchema,
  handle: z.string(),
  id: mastodonLocalId,
});
type Session = z.infer<typeof sessionSchema>;
export const mastodonCookie = "asm-mastodon-flow";
export function mastodonOAuthOrigin() {
  const url = new URL(process.env.NEXT_PUBLIC_URL ?? "http://127.0.0.1:3000");
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  ) {
    throw new Error("Invalid OAuth origin");
  }
  return url.origin;
}
function redirectUri(instance: string) {
  const url = new URL(
    "/api/protocols/mastodon/oauth/callback",
    mastodonOAuthOrigin()
  );
  url.searchParams.set("instance", instance);
  return url.href;
}
async function register(instance: string, signal: AbortSignal) {
  const redirect = redirectUri(instance);
  const key = `${prefix}app:${redirect}`;
  const cached = await redis.get(key);
  if (cached) {
    return appSchema.parse(openMastodon(key, cached));
  }
  const lock = `${key}:lock`;
  const owner = token();
  if (!(await redis.set(lock, owner, "EX", 15, "NX"))) {
    throw new ProtocolGatewayError(429, "registering_app");
  }
  try {
    const credentials = appSchema.parse(
      await mastodonRequest(instance, "/api/v1/apps", signal, {
        form: {
          client_name: "asocialmedia",
          website: mastodonOAuthOrigin(),
          redirect_uris: redirect,
          scopes,
        },
      })
    );
    await redis.set(key, sealMastodon(key, credentials), "EX", 90 * 86_400);
    return credentials;
  } finally {
    await redis.eval(
      "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end",
      1,
      lock,
      owner
    );
  }
}

async function remember(kind: string, data: unknown, seconds: number) {
  const code = token();
  const key = `${prefix + kind}:${code}`;
  await redis.set(key, sealMastodon(key, data), "EX", seconds);
  return code;
}
async function consume(kind: string, code: string) {
  const key = `${prefix + kind}:${ticketSchema.parse(code)}`;
  const saved = await redis.getdel(key);
  if (!saved) {
    throw new ProtocolGatewayError(410, "authorization_expired");
  }
  return openMastodon(key, saved);
}
export async function startMastodonOAuth(
  userId: string,
  instance: string,
  signal: AbortSignal,
  native?: z.infer<typeof nativeProof>
) {
  mastodonInstance.parse(instance);
  const app = await register(instance, signal);
  const ticket = await remember(
    "start",
    { userId, instance, native, app, verifier: token() },
    120
  );
  const url = new URL("/api/protocols/mastodon/oauth", mastodonOAuthOrigin());
  url.searchParams.set("ticket", ticket);
  return { url: url.href };
}
export async function launchMastodonOAuth(ticket: string) {
  const flow = flowSchema.parse(await consume("start", ticket));
  const state = await remember("state", flow, 600);
  const url = new URL(`https://${flow.instance}/oauth/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    state,
    scope: scopes,
    client_id: flow.app.client_id,
    redirect_uri: redirectUri(flow.instance),
    code_challenge_method: "S256",
    code_challenge: createHash("sha256")
      .update(flow.verifier)
      .digest("base64url"),
  }).toString();
  return { state, url: url.href };
}

async function save(userId: string, session: Session) {
  const accountId = `${session.instance}:${session.id}`;
  const providerId = "mastodon";
  await prisma.transaction(async (tx) => {
    if (
      !(await lockActiveAccount(tx, userId)) ||
      (await accountDeletionClaimIsHeld(tx, [
        {
          kind: "provider",
          provider: providerId,
          issuer: "",
          value: accountId,
        },
      ]))
    ) {
      throw new Error("Account unavailable");
    }
    const previous = await tx.orm.public.Accounts.where({
      userId,
      providerId,
    }).first();
    if (previous && previous.accountId !== accountId) {
      throw new Error("Disconnect the previous account first");
    }
    const fields = {
      issuer: "",
      scope: scopes,
      idToken: sealMastodon(`session:${userId}:${accountId}`, session),
    };
    await (previous
      ? tx.orm.public.Accounts.where({ id: previous.id }).updateAndCount(fields)
      : tx.orm.public.Accounts.create({
          userId,
          providerId,
          accountId,
          ...fields,
        }));
  });
}
export async function mastodonSession(userId: string) {
  const row = await prisma.orm.public.Accounts.where({
    userId,
    providerId: "mastodon",
  }).first();
  if (!row?.idToken) {
    return null;
  }
  return sessionSchema.parse(
    openMastodon(`session:${userId}:${row.accountId}`, row.idToken)
  );
}
export async function readMastodonConnection(userId: string) {
  const saved = await mastodonSession(userId);
  return { connected: Boolean(saved), handle: saved?.handle ?? "" };
}
export async function unlinkMastodon(userId: string, signal: AbortSignal) {
  const saved = await mastodonSession(userId).catch(() => null);
  await prisma.orm.public.Accounts.where({
    userId,
    providerId: "mastodon",
  }).deleteAndCount();
  if (saved) {
    await mastodonRequest(saved.instance, "/oauth/revoke", signal, {
      form: { ...saved.app, token: saved.token },
    }).catch(() => null);
  }
  return { connected: false, handle: "" };
}

export async function finishMastodonOAuth(
  params: URLSearchParams,
  cookie: string,
  viewer: string | undefined,
  signal: AbortSignal
) {
  if (cookie !== params.get("state")) {
    throw new Error("Invalid browser state");
  }
  const flow = flowSchema.parse(await consume("state", cookie));
  const { instance, app, userId, native } = flow;
  const target = native
    ? new URL("asocialmedia://settings?tab=account")
    : new URL("/settings?tab=account", mastodonOAuthOrigin());
  if (native) {
    target.searchParams.set("state", native.state);
  }
  try {
    if (instance !== params.get("instance") || (!native && viewer !== userId)) {
      throw new Error("Wrong session");
    }
    const credentials = z
      .object({
        access_token: identifier,
        token_type: z.string().toLowerCase().pipe(z.literal("bearer")),
        scope: z.string(),
      })
      .parse(
        await mastodonRequest(instance, "/oauth/token", signal, {
          form: {
            ...app,
            grant_type: "authorization_code",
            redirect_uri: redirectUri(instance),
            code: identifier.parse(params.get("code")),
            code_verifier: flow.verifier,
            scope: scopes,
          },
        })
      );
    if (
      !scopes
        .split(" ")
        .every((scope) => credentials.scope.split(" ").includes(scope))
    ) {
      throw new Error("Missing permissions");
    }
    const account = z
      .object({
        id: mastodonLocalId,
        username: z.string().regex(/^[a-z0-9_]{1,64}$/iu),
      })
      .parse(
        await mastodonRequest(
          instance,
          "/api/v1/accounts/verify_credentials",
          signal,
          { token: credentials.access_token }
        )
      );
    const session = {
      instance,
      app,
      token: credentials.access_token,
      id: account.id,
      handle: `${account.username}@${instance}`,
    };
    if (native) {
      const code = await remember("result", { userId, native, session }, 120);
      target.searchParams.set("code", code);
      target.searchParams.set("mastodon", "authorized");
    } else {
      await save(userId, session);
      target.searchParams.set("mastodon", "connected");
    }
  } catch {
    target.searchParams.set("mastodon", "error");
  }
  return target.href;
}
export async function finishNativeMastodon(
  userId: string,
  code: string,
  verifier: string
) {
  const result = z
    .object({ userId: z.string(), session: sessionSchema, native: nativeProof })
    .parse(await consume("result", code));
  if (
    result.userId !== userId ||
    !matchesNativeChallenge(verifier, result.native.challenge)
  ) {
    throw new ProtocolGatewayError(403, "wrong_session");
  }
  await save(userId, result.session);
  return { connected: true, handle: result.session.handle };
}
